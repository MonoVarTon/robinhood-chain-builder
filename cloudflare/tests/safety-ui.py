"""Synthetic browser suite. All HTTP calls are intercepted locally."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1] / "safety"
origin = "https://scan.example.test"
address = "0x" + "ab"*20
assets = {"/safety/": ("index.html","text/html"), "/sample-report/369": ("index.html","text/html"),
          "/safety/app.js": ("client.txt","application/javascript"), "/safety/app.css": ("design.txt","text/css")}
errors = []
counts = []
posts = []
def respond(route):
    r = route.request
    path = r.url.removeprefix(origin)
    if path in assets:
        file, mime = assets[path]
        body=(root/file).read_bytes()
        if file=='client.txt': body+=b'\n'+(root/'pro.txt').read_bytes()
        return route.fulfill(body=body, content_type=mime)
    if path == '/safety/count':
        counts.append(r.post_data_json)
        return route.fulfill(status=204)
    if path != "/safety/check":
        errors.append(path)
        return route.abort()
    posts.append(r.post_data_json)
    if mode == "error":
        return route.fulfill(status=502,json={"error":"Snapshot unavailable"})
    checks = [] if mode in ["empty","delegation"] else [
        dict(name=n,key="0x"+"a"*64,status="confirmed" if i==0 and mode=="proxy" else "not_detected",
             address=address if i==0 and mode=="proxy" else None) for i,n in enumerate(["implementation","admin","beacon"])]
    return route.fulfill(json=dict(address=address, network=network, kind=mode if not checks else "runtime",
        target=address if mode=="delegation" else None, checks=checks,chainId=4663 if network=="mainnet" else 46630,
        block="124" if mode=="proxy" else "123",hash="0x"+"f"*64,time="2026-12-18",explorer="https://example.test"))
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for width in [360,1440]:
        page=browser.new_page(viewport={"width":width,"height":740})
        page.add_init_script("window.walletRequests=[];window.ethereum={request:async ({method})=>{window.walletRequests.push(method);throw Error('unexpected wallet request')}}")
        page.set_default_timeout(4000)
        page.route("**/*",respond)
        page.on("pageerror",lambda err: errors.append(str(err)))
        page.goto(origin+"/safety/")
        box=page.locator("#go").bounding_box()
        assert box["y"]+box["height"] < 740, box
        expect(page.locator("#connect")).to_be_visible()
        expect(page.locator("#library")).to_be_hidden()
        assert not errors,errors
        page.fill("#address","0x123")
        page.click("#go")
        expect(page.locator("#notice")).to_contain_text("40 hexadecimal")
        for network in ["mainnet","testnet"]:
            for mode,label in [("runtime","Three slots zero"),("proxy","Proxy slot"),("empty","No code"),
                               ("delegation","Delegation marker"),("error","unavailable")]:
                page.select_option("#network",network)
                page.fill("#address"," "+address+" ")
                page.press("#address","Enter")
                expect(page.locator("#notice" if mode=="error" else "#heading")).to_contain_text(label)
                assert posts[-1]==dict(address=address,network=network)
                if mode=="error": expect(page.locator("#out")).to_be_hidden()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.clock.install()
        mode="runtime"
        page.fill("#address",address)
        page.click("#go")
        page.click("#save")
        expect(page.locator("#diff")).to_contain_text("No change")
        assert not page.is_checked('#source')
        page.check('#source')
        page.click("#monitor")
        mode="proxy"
        page.clock.fast_forward(301000)
        expect(page.locator("#diff")).to_contain_text("implementation")
        page.click("#monitor")
        assert posts[-1].get('source') is True
        page.uncheck('#source')
        network="mainnet"
        page.select_option("#network",network)
        page.click("#go")
        expect(page.locator("#diff")).to_contain_text("different")
        assert 'source' not in posts[-1]
        page.click("#clear")
        expect(page.locator("#diff")).to_contain_text("No baseline")
        page.goto(origin+"/sample-report/369")
        expect(page.locator("#tag")).to_contain_text("HISTORICAL")
        assert not counts
        for flag,value in [('doNotTrack','1'),('globalPrivacyControl',True)]:
            page.evaluate('([key,v])=>{Object.defineProperty(navigator,key,{value:v,configurable:true});document.querySelector("#counts").onchange.call(Object.assign(document.querySelector("#counts"),{checked:true}));delete navigator[key]}',[flag,value])
        page.evaluate("() => sessionStorage.clear()")
        page.goto(origin+'/safety/')
        page.fill('#address',address)
        page.click('#go')
        page.click('#save')
        page.evaluate("() => {let k='369.baseline.v2';localStorage.setItem(k, JSON.stringify({...JSON.parse(localStorage.getItem(k)),block:'bad'}))}")
        page.click('#go')
        expect(page.locator('#diff')).to_contain_text('Invalid baseline')
        mode='error'
        page.click('#go')
        expect(page.locator('#notice')).to_contain_text('unavailable')
        page.click('#clear')
        assert not page.evaluate("localStorage.getItem('369.baseline.v2')")
        assert not counts
        assert not page.evaluate("window.walletRequests")
        page.close()
    browser.close()
assert len(posts)==32 and not errors,(posts,errors)
print("20/20 browser scenarios, 6 local monitor checks plus invalid input and historical sample at both widths")
