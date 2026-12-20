"""Exercise Linux service and reverse proxy handoff in the isolated preview."""
from pathlib import Path
import sys
from playwright.sync_api import expect, sync_playwright

study = Path(__file__).parent.resolve()
shots = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if shots:
    shots.mkdir(parents=True, exist_ok=True)

with sync_playwright() as runner:
    browser = runner.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(offline=True, reduced_motion="reduce")
    page.add_init_script(path=study.parents[1] / "node_modules/axe-core/axe.min.js")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(3000)

    def button(text):
        return page.get_by_role("button", name=text, exact=True)

    def field(text):
        return page.get_by_label(text, exact=True)

    def check(tag):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), tag
        rows = page.locator(".install-plan,.install-modes,.host-files,.install-check,.install-layout,.install-layout aside,.install-layout form")
        wide = rows.evaluate_all("items=>items.filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.className)")
        assert not wide, [tag, wide]
        problems = page.evaluate("""async()=> (await axe.run(document.querySelector('main'),{
             runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
           })).violations.map(x=>[x.id,x.nodes.map(n=>[n.target,n.failureSummary])])""")
        assert not problems, [tag, problems]
        if shots:
            page.screenshot(path=shots / (tag+".png"), full_page=True)

    for width, dark in [(1440,False),(1024,True),(878,False),(768,True),(390,False),(320,True),(320,False)]:
        suffix=str(width)+("-dark" if dark else "")
        page.set_viewport_size({"width":width,"height":790})
        page.goto((study/"preview.html").as_uri()+"#linux-host")
        page.reload()
        expect(page.locator(".install-layout form h2")).to_be_focused()
        if dark:
            button("切换主题").click()
        button("核对文件").click()
        expect(field("站点域名")).to_be_focused()
        field("实例名称").fill("BAD")
        field("主机端口").fill("70000")
        button("核对文件").click()
        expect(field("实例名称")).to_be_focused()
        field("实例名称").fill("shop")
        button("核对文件").click()
        expect(field("主机端口")).to_be_focused()
        field("主机端口").fill("4599")
        field("站点域名").fill("desk.corp.test")
        field("Node.js 路径").select_option("system")
        button("PM2").focus()
        page.keyboard.press("Enter")
        expect(button("PM2")).to_have_attribute("aria-pressed","true")
        facts=page.locator("aside")
        expect(facts).to_contain_text("127.0.0.1:4599")
        check("host-"+suffix)
        button("Docker Compose").click()
        button("Linux 主机").click()
        expect(field("Node.js 路径")).to_have_value("system")
        for choice in ["systemd","PM2","NGINX","Traefik"]:
            button(choice).click()
            expect(field("主机端口")).to_have_value("4599")
            expect(field("Node.js 路径")).to_have_count(0 if choice in ("NGINX","Traefik") else 1)
            button("核对文件").click()
            expect(page.locator(".install-layout form h2")).to_be_focused()
            expect(button("下载文件")).to_be_disabled()
            if choice=="Traefik":
                expect(page.locator('.install-check')).to_contain_text('系统信任')
                check("proxy-"+suffix)
            page.get_by_role("checkbox").check()
            with page.expect_download() as event:
                button("下载文件").click()
            assert event.value.suggested_filename=="example-"+choice.lower()+".txt"
            assert "不可用于部署" in event.value.path().read_text()
            button("返回编辑").click()
            expect(field("站点域名")).to_have_value("desk.corp.test")
        button("重置参数").click()
        expect(field("站点域名")).to_have_value("")
        assert not errors, errors
        print("PASS", suffix, "Linux host and proxy")
    browser.close()
