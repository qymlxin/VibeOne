"""Exercise the offline recovery planner using prototype/delivery/preview.html."""
from pathlib import Path
import sys
from playwright.sync_api import expect, sync_playwright

study = Path(__file__).parent.resolve()
shots = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if shots:
    shots.mkdir(parents=True, exist_ok=True)

with sync_playwright() as browser:
    chrome = browser.chromium.launch(channel="chrome", headless=True)
    context = chrome.new_context(offline=True, reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(3000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.add_init_script(path=study.parents[1] / "node_modules/axe-core/axe.min.js")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def field(name):
        return page.locator(f"input[name={name}]")

    def inspect(tag, audit=False):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), tag
        wide = page.locator(".claim-impact,.install-layout,.install-method,.install-buttons,.install-field,.install-ack,.install-check pre,aside dd").evaluate_all(
            "rows=>rows.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)"
        )
        assert not wide, [tag, wide]
        if shots:
            page.screenshot(path=shots / f"{tag}.png", full_page=True)
        if audit:
            result = page.evaluate("""async()=> {
              const report=await axe.run(document.querySelector('main'),{runOnly:{
                type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']
              }})
              return report.violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])])
            }""")
            assert not result, [tag, result]

    for width, dark in [(1440, False), (930, True), (390, False), (320, True)]:
        page.set_viewport_size({"width":width,"height":830})
        page.goto((study / "preview.html").as_uri()+"#claim-recovery")
        page.reload()
        if dark:
            button("切换主题").click()
        entry = button("备份与恢复")
        entry.focus()
        page.keyboard.press("Enter")
        expect(page.get_by_role("heading",name="Kubernetes 备份与恢复")).to_be_focused()
        inspect(f"backup-{width}", True)
        button("核对文件").click()
        expect(field("snapshot")).to_be_focused()
        field("snapshot").fill("orders-20281220")
        field("image").fill("registry.corp.example/engineering/vibeone@sha256:"+"b"*64)
        field("archive").fill("archive-"+"z"*54)
        field("keySecret").fill("orders-sign")
        button("核对文件").click()
        expect(button("下载文件")).to_be_disabled()
        button("返回编辑").click()
        expect(field("snapshot")).to_have_value("orders-20281220")
        for action in ["校验","演练","恢复"]:
            button(action).click()
            expect(button(action)).to_have_attribute("aria-pressed","true")
            expect(field("keySecret")).to_have_value("")
            expect(field("sha256")).to_have_value("")
            field("keySecret").fill("orders-verify")
            field("sha256").fill("f"*64)
            if action == "恢复":
                field("target").fill("orders-data")
                button("核对文件").click()
                expect(field("target")).to_be_focused()
                expect(page.get_by_role("alert")).to_contain_text("空卷")
                inspect(f"invalid-{width}", True)
                field("target").fill("orders-new")
            else:
                expect(field("source")).to_have_count(0)
                expect(field("target")).to_have_count(0)
        button("核对文件").click()
        expect(page.get_by_label("文件内容",exact=True)).to_contain_text("orders-new")
        expect(button("下载文件")).to_be_disabled()
        page.get_by_role("checkbox").check()
        button("下载文件").click()
        expect(page.get_by_role("alert")).to_contain_text("下载失败")
        inspect(f"review-{width}", True)
        button("返回编辑").click()
        button("核对文件").click()
        expect(button("下载文件")).to_be_disabled()
        button("返回安装方案").click()
        expect(entry).to_be_focused()
        print("PASS", width, "dark" if dark else "light",flush=True)
    assert not errors, errors
    chrome.close()
