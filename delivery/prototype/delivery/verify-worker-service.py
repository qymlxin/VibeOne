"""Exercise the worker host instructions using prototype/delivery/preview.html."""
from pathlib import Path
import json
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
        wide = page.locator(".worker-setup,.worker-method,.worker-service,.worker-prep,.worker-steps li,.worker-service code").evaluate_all(
            "rows=>rows.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)"
        )
        assert not wide, [tag, wide]
        if shots:
            page.screenshot(path=shots / f"{tag}.png", full_page=True)
        if audit:
            result = page.evaluate("""async()=> {
              const report=await axe.run(document.querySelector('[role=dialog]') || document.querySelector('main'),{runOnly:{
                type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']
              }})
              return report.violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])])
            }""")
            assert not result, [tag, result]

    for width,dark in [(1440,False),(760,True),(390,False),(320,True)]:
        page.set_viewport_size({"width":width,"height":860})
        page.goto((study / "preview.html").as_uri()+"#worker")
        page.reload()
        if dark:
            button("切换主题").click()
        mode=page.get_by_label("模拟状态")
        method=button("Linux 服务")
        codex=page.get_by_label("Codex",exact=True)
        claude=page.get_by_label("Claude Code",exact=True)
        command=page.locator(".worker-prep code")
        service=page.locator(".worker-service")
        def save(label="下载接入文件"):
            with page.expect_download() as pending:
                button(label).click()
            file=pending.value
            contents=json.loads(file.path().read_bytes())
            file.delete()
            return contents
        expect(button("终端")).to_have_attribute("aria-pressed","true")
        method.focus()
        page.keyboard.press("Space")
        expect(service).to_contain_text("请先选择")
        codex.check()
        expect(command).to_have_count(0)
        expect(service).to_contain_text("请下载")
        assert save()["engines"]==["codex"]
        method.focus()
        page.keyboard.press("Tab")
        expect(command).to_be_focused()
        expected=command.inner_text()
        assert expected==page.evaluate("getSelection().toString()")
        assert 'worker:systemd -- --from ../SHOP.worker.json' in expected
        assert 'https://' not in expected and '--access workspace-write' in expected
        inspect(f"host-{width}",True)
        claude.check()
        expect(command).to_have_count(0)
        assert save()["engines"]==["codex","claude"]
        expect(command).to_contain_text("--engines codex,claude")
        mode.select_option("stale")
        expect(command).to_have_count(0)
        button("重试").click()
        expect(command).to_contain_text("--engines codex,claude")
        mode.select_option("local")
        expect(service).to_contain_text("需要 HTTPS")
        expect(command).to_have_count(0)
        mode.select_option("locked")
        method.click()
        codex.check()
        assert save()["readOnly"]
        expect(command).to_contain_text("--engines codex --access read-only")
        method.focus()
        page.keyboard.press("Tab")
        inspect(f"locked-{width}",True)
        button("终端").click()
        expect(service).to_have_count(0)
        mode.select_option("demo")
        method.click()
        claude.check()
        assert save("下载演示样例")["demo"]
        expect(command).to_have_count(0)
        expect(service).to_contain_text("演示文件不能")
        mode.select_option("empty")
        method.click()
        expect(service).to_contain_text("请先配置")
        mode.select_option("error")
        expect(method).to_have_count(0)
        mode.select_option("loading")
        expect(method).to_have_count(0)
        mode.select_option("forbidden")
        expect(method).to_have_count(0)
        print("PASS",width,"dark" if dark else "light")
    assert not errors,errors
    chrome.close()
