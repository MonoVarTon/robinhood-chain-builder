"""Offline browser exercise of the deployable HTML and JS. No provider, real keys or RPC."""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from urllib.parse import urlsplit
import json

root=Path(__file__).resolve().parents[1]/"safety"
origin="https://example.test"
wallet="0x"+"a"*40
contract="0x"+"b"*40
hash_="0x"+"c"*64
receipt="0x"+"d"*64
merchant="0x2a238308633acecdd8e4a8a8a64b802247c45321"
usdg="0x5fc5360d0400a0fd4f2af552add042d716f1d168"
def intercept(route):
    req=route.request
    path=urlsplit(req.url).path
    assert req.url.startswith(origin+"/")
    assets={"/safety/":("index.html","text/html"),"/safety/app.js":("client.txt","application/javascript"),"/safety/app.css":("design.txt","text/css")}
    if path in assets:
        file,kind=assets[path]
        content=(root/file).read_text("utf8")
        if file=="client.txt":content+="\n"+(root/"pro.txt").read_text("utf8")
        return route.fulfill(body=content,content_type=kind+"; charset=utf-8")
    def reply(**fields):return route.fulfill(json=fields)
    body=req.post_data_json if req.post_data else {}
    if path=="/api/wallet-connect-config":return reply(projectId="demo")
    if path=="/safety/check":return reply(network="mainnet",address=contract,block="50",hash=hash_,kind="runtime",chainId=4663,checks=[],rules=4,explorer=origin)
    if state.get("fail")==path:
        return route.fulfill(status=503,json={"error":"Temporary sync outage"})
    if path=="/api/status":return reply(payments="enabled-with-manual-refund-review")
    if path=="/api/holder/challenge":return reply(wallet=wallet,message="Origin: "+origin+"\nWallet: "+wallet+"\nNonce: fixture",challengeId="id",chainId=4663)
    if path=="/api/holder/verify":return reply(wallet=wallet,verified=True,proofToken="f"*64,proofExpiresAt="2099-01-01",balance="760000",benefits=dict(tier="holder",discountedReportUsdCents=state.get("price",340),historyAvailable=state.get("history",True)))
    if path=="/api/commerce/account":return reply(wallet=wallet,trialAvailable=not state["trial"],subscriptionRemaining=state.get("credits",0),reports=state.get("reports",[]),invoices=state.get("bills",[]))
    if path=="/api/commerce/support":
        state["support"]=state.get("support",0)+1
        state["bills"][0]["supportStatus"]="open"
        return reply(status="open")
    if path=="/api/commerce/recover":
        return reply(invoiceId=body["invoiceId"],scanId="1",accessToken="replacement")
    if path=="/api/commerce/watch":
        if req.method=="POST":
            state["watch"]=[dict(id="watch1",network="mainnet",contract=body["contract"],status="pending")]
        if req.method=="DELETE":state["watch"]=[]
        return reply(watches=state.get("watch",[]))
    if path=="/api/scan":
        assert body["hash"]==hash_
        state["id"]+=1
        return reply(scanId=str(state["id"]),blockHash=hash_,report=dict(contract=contract,network="mainnet",snapshotBlock="50"))
    if path=="/api/commerce/unlock":
        if not state["paid"]:assert body.get("use")=="trial" and not state["trial"]
        state["trial"]=True
        state["fail"]=state.pop("after_unlock",None)
        return reply(scanId=body["scanId"],report={},markdown="Private report "+body["scanId"])
    if path=="/api/invoices":
        if state.pop("stale",False):
            return route.fulfill(status=409,json={"error":"Price changed"})
        state["quotes"]=state.get("quotes",0)+1
        assert body["expectedCents"]==340
        return reply(invoiceId="fixture",asset="USDG",tokenContract=usdg,chainId=4663,recipient=merchant,accessToken="test",quotedUsdCents=340,amountWei="3400001",expiresAt="2099-01-01",product="pro-single",scanId=body["scanId"])
    if path=="/api/invoices/fixture":return reply(status="created",recipient=merchant,amount_wei="3400001")
    if path=="/api/payments/verify":
        assert body["txHash"]==receipt
        state["paid"]=True
        return reply(status="confirmed")
    raise AssertionError(path)
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    for width in (360,1440):
        state={"trial":False,"paid":False,"id":0}
        p=browser.new_page(viewport=dict(width=width,height=800))
        p.set_default_timeout(5000)
        p.route("**/*",intercept)
        p.add_init_script("""window.sent=[];window.ethereum={on:(key,f)=>window[key]=f,request:async({method,params})=>{
        if(method==='eth_sendTransaction'){
            if(window.reject){const code=window.reject;window.reject=null;throw Object.assign(new Error('fixture'),{code})}
            sent.push(params[0]);return '0x'+'d'.repeat(64)}
        if(method==='eth_chainId')return '0x1237';
        if(method==='personal_sign'){if(window.hang)return new Promise(r=>window.late=r);if(window.switchNow)window.accountsChanged();return 'signature'}
        return ['0x'+'a'.repeat(40)]}}""")
        p.goto(origin+"/safety/")
        p.evaluate('''() => {window.RobinhoodWalletConnect={createProvider:async()=>({on(k,f){this.listener=f},async connect(){await this.listener('wc:fixture');return new Promise(()=>{})}}),toDataURL:async()=> 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='}}''')
        p.click('a[href="#recovery"]')
        expect(p.locator('#recovery')).to_have_attribute('open','')
        p.click('#connect')
        expect(p.locator('#pair')).to_be_visible()
        expect(p.locator('#qr')).to_be_visible()
        assert p.evaluate('scrollY===0 && sent.length===0')
        p.keyboard.press('Escape')
        expect(p.locator('#pair')).to_be_hidden()
        p.wait_for_function("!document.getElementById('qr').hasAttribute('src')")
        p.evaluate("window.switchNow=true")
        p.click("#injected")
        expect(p.locator("#feedback")).to_contain_text("Wallet changed")
        expect(p.locator("#benefits")).to_be_empty()
        p.evaluate("window.switchNow=false")
        p.clock.install()
        p.click('#connect')
        expect(p.locator('#qr')).to_be_visible()
        p.clock.fast_forward(121000)
        expect(p.locator('#retry')).to_be_visible()
        assert p.locator('#qr').get_attribute('src') is None
        p.click('#pairclose')
        p.set_default_timeout(4300)
        p.click('#prepare')
        expect(p.locator('#purchase')).to_be_visible()
        expect(p.locator('#buyPlan')).to_be_focused()
        p.keyboard.press('Escape')
        p.locator(".plans article").nth(3).click(position={"x":12,"y":20})
        expect(p.locator("#buyAddress")).to_be_focused()
        expect(p.locator("#buyTitle")).to_contain_text("30-day pass")
        p.fill("#buyAddress","bad")
        p.click("#buyCheck")
        expect(p.locator("#feedback")).to_contain_text("40 hex")
        p.fill("#buyAddress",contract)
        p.click("#buyCheck")
        expect(p.locator('#buyBrowser')).to_be_visible()
        expect(p.locator('#feedback')).not_to_contain_text('Working')
        p.click("#buyMobile")
        expect(p.locator('#qr')).to_be_visible()
        p.click('#pairclose')
        expect(p.locator('#purchase')).to_be_visible()
        p.evaluate("window.hang=true")
        p.click("#buyBrowser")
        p.wait_for_function("typeof window.late==='function'")
        p.click("#buyClose")
        expect(p.locator("#purchase")).to_be_hidden()
        p.evaluate("window.hang=false;window.late('signature')")
        expect(p.locator("#benefits")).to_be_empty()
        p.click('[data-plan="month"]')
        p.click("#buyBrowser")
        expect(p.locator("#benefits")).to_contain_text("$3.40")
        expect(p.locator("#order")).to_contain_text("Review pass payment")
        assert not p.locator("#order").get_by_text("Review payment",exact=False).count()
        expect(p.locator("#order").get_by_text("Review pass payment",exact=False)).to_be_disabled()
        p.select_option("#buyAsset","ETH")
        expect(p.locator("#order").get_by_text("Review pass payment",exact=False)).to_be_enabled()
        for plan in ("holder","single"):
            p.select_option('#buyPlan',plan)
            expect(p.locator("#order")).to_contain_text("Review payment")
            expect(p.locator("#buyAsset")).to_have_value("")
            assert "Review pass payment" not in p.inner_text("#order")
        assert state["id"]==1 and not state.get("quotes") and p.evaluate("sent.length===0")
        if p.locator('#purchase').is_visible():p.click('#buyClose')
        p.click('[data-plan="trial"]')
        expect(p.locator("#buyAsset")).to_be_hidden()
        p.click('#buyClose')
        p.click('#connect')
        expect(p.locator('#profile')).to_be_visible()
        expect(p.locator('#qr')).to_be_hidden()
        p.click('#pairclose')
        p.click('#upgrade')
        p.select_option('#buyPlan','trial')
        state["after_unlock"]="/api/commerce/watch"
        p.get_by_text("Use my free PRO report").click()
        expect(p.locator("#feedback")).to_contain_text("Account sync delayed")
        state["fail"]=None
        expect(p.locator("#content")).to_contain_text("Private report 1")
        if p.locator('#purchase').is_visible():p.click('#buyClose')
        p.click('[data-plan="trial"]')
        expect(p.locator("#order")).to_contain_text("already used")
        if p.locator('#purchase').is_visible():p.click('#buyClose')
        p.click('[data-plan="holder"]')
        expect(p.locator("#order")).to_contain_text("Review payment")
        p.select_option("#buyAsset","USDG")
        p.get_by_text("Review payment",exact=False).click()
        expect(p.locator("#order")).to_contain_text("3.400001")
        expect(p.locator("#order")).to_contain_text("Block 50")
        assert p.evaluate("sent.length===0 && document.documentElement.scrollWidth<=innerWidth")
        pay=p.get_by_text("Confirm transfer in wallet")
        p.click("#buyClose")
        expect(p.locator("#purchase")).to_be_hidden()
        expect(p.locator("#resumeInvoice")).to_be_visible()
        expect(p.locator("#reload")).to_be_enabled()
        p.click("#resumeInvoice")
        expect(pay).to_be_visible()
        assert state["quotes"]==1 and p.evaluate("sent.length===0")
        p.evaluate("window.reject=4001")
        pay.click()
        expect(p.locator("#feedback")).to_contain_text("Cancelled in wallet")
        expect(pay).to_be_enabled()
        assert p.evaluate("sent.length===0") and state["quotes"]==1
        state["after_unlock"]="/api/status"
        pay.click()
        expect(p.locator("#feedback")).to_contain_text("Account sync delayed")
        state["fail"]=None
        expect(p.locator("#content")).to_contain_text("Private report 2")
        tx=p.evaluate("sent")
        assert len(tx)==1 and tx[0]["to"]==usdg and tx[0]["data"]=="0xa9059cbb"+merchant[2:].zfill(64)+format(3400001,'064x')
        assert state["quotes"]==1
        if p.locator('#purchase').is_visible():p.click('#buyClose')
        p.click('[data-plan="month"]')
        expect(p.locator("#order")).to_contain_text("Review pass payment")
        p.click('#buyClose')
        p.select_option("#network","testnet")
        expect(p.locator("#order")).to_be_empty()
        p.click("#logout")
        expect(p.locator("[aria-pressed=true][data-plan]")).to_have_count(0)
        assert not p.inner_text("#content")
        p.select_option("#network","mainnet")
        p.click("#go")
        expect(p.locator("#go")).to_be_enabled()
        state["history"]=False
        p.click("#injected")
        expect(p.locator("#benefits")).to_contain_text("Historical balance unavailable")
        if p.locator('#purchase').is_visible():p.click('#buyClose')
        p.click('[data-plan="holder"]')
        expect(p.locator("#order")).to_contain_text("discount unavailable")
        expect(p.locator("#buyAsset")).to_be_hidden()
        state["credits"]=2
        if p.locator('#purchase').is_visible():p.click('#buyClose')
        p.click('[data-plan="month"]')
        expect(p.locator("#order")).to_contain_text("Use one pass credit")
        expect(p.locator("#buyAsset")).to_be_hidden()
        p.evaluate("window.accountsChanged()")
        expect(p.locator("#order")).to_be_empty()
        assert state["quotes"]==1 and len(p.evaluate("sent"))==1
        state["price"]=220
        state["history"]=True
        p.click('#injected')
        expect(p.locator('#benefits')).to_contain_text('$2.20')
        state["price"]=270
        p.click('#recheck')
        expect(p.locator('#benefits')).to_contain_text('$2.70')
        p.click('#connect')
        p.click('#another')
        expect(p.locator('#qr')).to_be_visible()
        p.click('#pairclose')
        # A rejected transport is not a wallet refusal. Never expose a second send.
        state.update(price=340,credits=0,trial=True,paid=False)
        p.evaluate('localStorage.clear()')
        if p.locator('#logout').is_visible():p.click('#logout')
        p.click('#injected')
        expect(p.locator('#benefits')).to_contain_text('$3.40')
        p.click('[data-plan="single"]')
        p.select_option('#buyAsset','USDG')
        p.get_by_text('Review payment',exact=False).click()
        p.evaluate("window.reject=-32000")
        pay.click()
        expect(p.locator('#feedback')).to_contain_text('Transfer status unknown')
        expect(pay).to_be_hidden()
        assert len(p.evaluate('sent'))==1
        state["bills"]=[dict(invoiceId="fixture",priceUsdCents=340,scanId="1",asset="USDG",status="created",expiresAt="2099-01-01")]
        state["reports"]=[dict(scanId="1",network="mainnet",contract=contract,access="paid",snapshotBlock="50",createdAt="2026-12-19",monitorUntil="2099-01-01",monitorSlots=1)]
        p.click("#buyClose")
        expect(p.locator("#reload")).to_be_enabled()
        p.click("#reload")
        expect(p.locator("#payments")).to_contain_text("Request support review")
        assert not state.get("support")
        p.once("dialog",lambda d:d.dismiss())
        p.get_by_text("Request support review").click()
        assert not state.get("support")
        p.once("dialog",lambda d:d.accept())
        p.get_by_text("Request support review").click()
        expect(p.locator("#payments")).to_contain_text("Support review: open")
        assert state["support"]==1
        p.get_by_text("Recover / verify").click()
        expect(p.locator("#checkout")).to_contain_text("Quote expires")
        expect(p.locator("#order")).to_be_empty()
        expect(p.locator("#resumeInvoice")).to_be_hidden()
        expect(pay).to_have_count(0)
        p.get_by_text("Monitor · ",exact=False).click()
        expect(p.locator("#watches")).to_contain_text("pending")
        p.locator("#watches button").click()
        expect(p.locator("#watches")).to_be_empty()
        state["paid"]=True
        p.locator("#history").get_by_text("Read",exact=True).click()
        expect(p.locator("#content")).to_contain_text("Private report")
        for kind in ("md","json"):
            with p.expect_download() as saved:p.click("#"+kind)
            assert saved.value.suggested_filename.endswith("."+kind)
        p.evaluate("window.print=()=>window.printRequested=true")
        p.click("#pdf")
        assert p.evaluate("window.printRequested")
        state["reports"]=[dict(scanId="3",network="testnet",contract=contract,access=None,snapshotBlock="62",createdAt="2026-12-18")]
        state["stale"]=True
        state["bills"]=[]
        p.click("#reload")
        p.locator("#history").get_by_text("Review",exact=True).click()
        p.get_by_text("Review payment",exact=False).click()
        expect(p.locator("#feedback")).to_contain_text("price changed")
        p.get_by_text("Sign in again & refresh price").click()
        expect(p.locator("#order")).to_contain_text("testnet · Block 62")
        p.click("#buyClose")
        p.click("#logout")
        expect(p.locator("#content")).to_be_empty()
        p.evaluate("""window.RobinhoodWalletConnect.createProvider=async()=>({
            ...window.ethereum,session:{},async disconnect(){this.session=null}
        })""")
        p.click('[data-plan="single"]')
        p.select_option("#buyAsset","ETH")
        p.click("#buyMobile")
        expect(p.locator("#continue")).to_be_visible()
        p.click("#continue")
        expect(p.locator("#order")).to_contain_text("Review payment")
        expect(p.locator("#buyAsset")).to_have_value("ETH")
        p.click("#buyClose")
        p.click("#connect")
        p.click("#profile")
        expect(p.locator("#library")).to_be_visible()
        p.click("#logout")
        assert state["support"]==1 and len(p.evaluate("sent"))==1
        p.close()
    browser.close()
print("Two widths, signed tier, trial, correct quote, explicit click, fixture only, private report and logout passed")
