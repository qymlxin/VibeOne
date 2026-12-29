"""Exercise the project switcher using prototype/delivery/preview.html."""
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
        wide = page.locator(".dialog,.ps-picker,.ps-list li,.ps-bell,.ps-detail,.ps-label,.ps-project,.ps-paging,.ps-tools,.ps-field").evaluate_all(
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

    for width,dark in [(1440, False), (925, True), (390, False), (320, True)]:
        page.set_viewport_size({"width":width,"height":850})
        page.goto((study / "preview.html").as_uri()+"#project-switcher")
        page.reload()
        if dark:
            button("切换主题").click()
        def enter(mode):
            page.get_by_label("模拟状态").select_option(mode)
            button("切换项目").focus()
            page.keyboard.press("Enter")
            expect(page.get_by_role("dialog")).to_be_visible()

        search=page.get_by_label("搜索项目名称或编号")
        lab=button("打开 LAB 的通知，0 条未读")
        enter("normal")
        expect(button("打开 VO 的通知，12 条未读")).to_be_visible()
        expect(lab).to_be_visible()
        expect(page.locator(".ps-list li")).to_have_count(6)
        expect(page.locator(".ps-project").first).to_have_attribute("aria-current","true")
        first=page.locator(".ps-project").first
        assert first.locator(".ps-label").bounding_box()["x"]==first.locator(".ps-detail").bounding_box()["x"]
        button("刷新未读数").click()
        expect(page.locator(".ps-note")).to_contain_text("正在读取")
        expect(lab).to_be_visible()
        expect(button("刷新未读数")).to_be_focused()
        inspect(f"list-{width}",True)
        button("下一页项目").click()
        expect(search).to_be_focused()
        expect(button("打开 SERVICE2026X 的通知，12345678 条未读")).to_be_visible()
        inspect(f"long-{width}",True)
        button("上一页项目").click()
        search.fill("不在此处")
        expect(page.locator(".ps-list li")).to_have_count(0)
        button("清空项目搜索").click()
        expect(search).to_be_focused()
        search.fill("财务")
        expect(page.locator(".ps-list li")).to_have_count(1)
        button("打开 FIN 的通知，1 条未读").focus()
        page.keyboard.press("Enter")
        expect(page.locator(".ps-choice")).to_have_text("FIN · 我的通知")
        enter("error")
        expect(button("重新加载")).to_be_visible()
        inspect(f"error-{width}",True)
        button("重新加载").click()
        expect(lab).to_be_visible()
        page.keyboard.press("Escape")
        expect(button("切换项目")).to_be_focused()
        enter("slow")
        page.wait_for_timeout(205)
        expect(page.locator(".ps-note")).to_contain_text("正在读取")
        search.fill("lab")
        expect(lab).to_be_visible()
        page.wait_for_timeout(720)
        expect(lab).to_be_visible()
        expect(page.locator(".ps-list li")).to_have_count(1)
        page.locator(".ps-project").click()
        expect(page.locator(".ps-choice")).to_have_text("LAB · 需求池")
        print("PASS",width,"dark" if dark else "light")
    assert not errors,errors
    chrome.close()
