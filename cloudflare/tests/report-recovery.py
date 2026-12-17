"""Run with python tests/report-recovery.py after installing Playwright and Chromium.
No live requests, payments or real wallet. All routes have a synthetic origin.
"""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import json

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1] / "public"
ORIGIN = "http://127.0.0.1:43219"
SCAN = "scan_12345678-1234-1234-1234-123456789012"
TOKEN = "11111111-aaaa-4bbb-8ccc-012345678901"
ADDRESS = "0x" + "ab" * 20
TX = "0x" + "d" * 64
INVOICE = dict(invoiceId="lg_12345678-1234-1234-1234-123456789012", scanId=SCAN,
               accessToken=TOKEN, asset="ETH", network="mainnet", chainId=4663,
               amountWei="12345", recipient=ADDRESS, expiresAt="2099-01-01T00:00:00Z")
REPORT = dict(network="mainnet", contract=ADDRESS, snapshotBlock="42", evidence=[],
              paidReport={"priceUsdCents": 2900}, coverageLimitations=[], disclaimer="Fixture")
RAW = json.dumps(REPORT)
MD = "# Evidence\n\nSynthetic ✓"
DIGEST = sha256((RAW + "\n" + MD).encode()).hexdigest()
state = {"mode": "pending", "bills": 0, "reads": 0}
violations = []


def handle(route):
    req = route.request
    path = urlsplit(req.url).path
    auth = req.headers.get("authorization")
    if TOKEN in req.url or TOKEN in (req.post_data or "") or any(
        TOKEN in v for k, v in req.headers.items() if k != "authorization"
    ):
        violations.append("secret outside authorization header")
    if req.url.startswith("https://fonts.googleapis.com/css2?") and req.resource_type == "stylesheet" and not auth:
        return route.fulfill(content_type="text/css", body="")
    if not req.url.startswith(ORIGIN + "/"):
        violations.append("external request")
        return route.abort()
    if path in ("/api/payments/verify", "/api/reports/" + SCAN):
        if auth != "Bearer " + TOKEN or state["mode"] == "denied":
            return route.fulfill(status=404, json={"error": "Access denied"})
        if path.endswith("verify"):
            assert req.post_data_json == {"invoiceId": INVOICE["invoiceId"], "txHash": TX}
            if state["mode"] == "revoked":
                return route.fulfill(status=409, json={"error": "Review required"})
            return route.fulfill(json={"status": "pending" if state["mode"] == "pending" else "confirmed"})
        state["reads"] += 1
        return route.fulfill(json=dict(scan_id="another" if state["mode"] == "wrong" else SCAN,
                                       report_hash=DIGEST, snapshot_block="42",
                                       json_report=RAW, markdown_report="changed" if state["mode"] == "bad" else MD))
    if auth:
        violations.append("unexpected authorization header")
    if path == "/api/scan":
        return route.fulfill(json=dict(scanId=SCAN, report=REPORT))
    if path == "/api/invoices":
        state["bills"] += 1
        return route.fulfill(status=201, json=INVOICE)
    if path in ("/scan.html", "/worker-app.js", "/styles.css"):
        return route.fulfill(path=ROOT / path[1:])
    if path == "/wallet-connect.bundle.js":
        return route.fulfill(content_type="application/javascript", body="")
    return route.fulfill(status=404, json={})


with TemporaryDirectory() as profile, sync_playwright() as pw:
    def open_scan():
        ctx = pw.chromium.launch_persistent_context(profile, headless=True, service_workers="block")
        ctx.route("**/*", handle)
        page = ctx.pages[0]
        page.set_default_timeout(3500)
        page.on("console", lambda msg: violations.append("secret in console") if TOKEN in msg.text else None)
        page.on("pageerror", lambda err: violations.append("page error " + str(err).replace(TOKEN, "***")))
        page.goto(ORIGIN + "/scan.html")
        return ctx, page

    context, page = open_scan()
    def submit(page):
        page.evaluate("""() => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
          detail: {info: {name:'Fixture',uuid:'fixture'}, provider: {on() {}, async request({method}) {
            if (method === 'eth_chainId') return '0x1237';
            if (method === 'eth_sendTransaction') return '0x'+'d'.repeat(64);
            if (method === 'eth_accounts' || method === 'eth_requestAccounts') return ['0x'+'ab'.repeat(20)];
            throw Error('Unexpected wallet action');
          }}}
        }))""")
        page.fill("#contractAddress", ADDRESS)
        page.select_option("#network", "mainnet")
        page.check('[name="readOnlyAcknowledged"]')
        page.click('#scanForm button[type="submit"]')
        page.click("#createInvoice")
        page.click('[data-wallet-key="fixture"]')

    submit(page)
    expect(page.locator("#walletPaymentStatus")).to_contain_text("waiting for receipt")
    page.close()
    context.close()
    state["mode"] = "confirmed"
    context, page = open_scan()
    expect(page.locator("#reportDetails")).to_be_visible()
    assert page.locator("#jsonReport").text_content() == RAW
    assert page.locator("#markdownReport").text_content() == MD
    assert TOKEN not in page.content()
    expect(page.locator("#createInvoice")).not_to_be_visible()
    with page.expect_download() as download:
        page.click("#downloadJson")
    assert download.value.path().read_bytes() == RAW.encode()
    context.close()
    for mode in ("bad", "wrong", "revoked", "denied"):
        state["mode"] = mode
        context, page = open_scan()
        expect(page.locator("#paymentMessage")).to_contain_text(
            {"revoked": "Review required", "denied": "Access denied"}.get(mode, "integrity"))
        expect(page.locator("#reportDetails")).not_to_be_visible()
        assert not page.locator("#jsonReport").text_content()
        context.close()
    assert state["reads"] == 3
    assert state["bills"] == 1
    # Simulate disabled browser storage on a fresh profile with a transient verification failure.
    state["mode"] = "denied"
    with TemporaryDirectory() as fresh:
        profile = fresh
        context, page = open_scan()
        try:
            page.evaluate("""() => { Storage.prototype.setItem = () => { throw Error('Storage blocked'); }; }""")
            submit(page)
            expect(page.locator("#paymentMessage")).to_contain_text("Access denied")
            expect(page.locator("#scanMessage")).to_contain_text("storage is unavailable")
            state["mode"] = "confirmed"
            page.click("#retrieveReport")
            expect(page.locator("#reportDetails")).to_be_visible()
            assert state["bills"] == 2 and state["reads"] == 4
        finally:
            context.close()
    assert not violations, violations
    print("PASS: restart, invoice count, JSON download, Markdown, digest, scan ID, revocation, token confinement")
