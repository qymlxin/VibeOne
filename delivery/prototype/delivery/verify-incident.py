"""Exercise the incident handoff and review screens using prototype/delivery/preview.html."""
from pathlib import Path
import re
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
        wide = page.locator(".case-view,.case-stats,.case-view fieldset,.case-grid,.case-review,.dialog,.filters,.case-action,.case-view h3").evaluate_all(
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

    for width, dark in [(1440, False), (930, True), (390, False), (320, True)]:
        page.set_viewport_size({"width":width,"height":830})
        page.goto((study / "preview.html").as_uri()+"#incident-case")
        page.reload()
        if dark:
            button("切换主题").click()

        def open_case(mode):
            page.get_by_label("模拟状态").select_option(mode)
            entry=button("处置与复盘")
            entry.focus()
            page.keyboard.press("Enter")
            expect(page.get_by_role("dialog")).to_be_visible()

        def close_case():
            page.keyboard.press("Escape")
            expect(button("处置与复盘")).to_be_focused()

        inspect(f"row-{width}",True)
        button("待复盘").click()
        expect(page.get_by_text("没有匹配的事件")).to_be_visible()
        open_case("active")
        inspect(f"timeline-{width}",True)
        button("交接事件").click()
        page.get_by_label("交接给").select_option("lin")
        page.get_by_label("交接说明").fill("验证告警是否恢复")
        inspect(f"handoff-{width}",True)
        page.locator("footer").get_by_text("交接事件").click()
        expect(page.get_by_role("status")).to_have_text("已保存 · handover")
        open_case("open")
        expect(button("交接事件")).to_have_count(0)
        button("SRE 只读分析").click()
        expect(page.get_by_label("补充指令")).to_have_value(re.compile(".*证据.*"))
        inspect(f"ai-{width}",True)
        button("返回").click()
        close_case()
        open_case("ineligible")
        expect(button("SRE 只读分析")).to_have_count(0)
        expect(page.get_by_text("该需求当前阶段不支持 SRE 分析。")).to_be_visible()
        inspect(f"unavailable-{width}",True)
        close_case()
        open_case("obsolete")
        button("查看关联事件").focus()
        expect(page.get_by_text("需求或事件已更新",exact=False)).to_be_visible()
        inspect(f"obsolete-{width}",True)
        page.keyboard.press("Enter")
        expect(page.get_by_role("dialog")).to_have_count(0)
        open_case("new")
        button("发布复盘").click()
        button("移除第 1 项").click()
        expect(page.get_by_label("无需整改的理由")).to_be_visible()
        page.get_by_label("原因状态").select_option("investigating")
        expect(button("移除第 1 项")).to_have_count(0)
        inspect(f"writing-{width}",True)
        button("新增整改").click()
        page.get_by_label("整改标题").last.fill("限制大单同步导出")
        page.get_by_label("负责人").last.select_option("liu")
        page.get_by_label("截止日").last.fill("2099-09-01")
        inspect(f"assign-{width}",True)
        button("移除第 1 项").click()
        expect(page.get_by_label("整改标题")).to_have_value("限制大单同步导出")
        close_case()
        open_case("actions")
        inspect(f"review-{width}",True)
        page.get_by_text("查看历次版本",exact=False).click()
        expect(page.get_by_text("v1",exact=False)).to_be_visible()
        page.get_by_text("分工与处置记录",exact=False).click()
        button("转为跟进收件").click()
        preview=page.locator(".case-snippet").inner_text()
        assert "A-1" in preview and "刘岩" not in preview and "排查" not in preview and "门店" not in preview
        inspect(f"follow-{width}",True)
        button("返回").click()
        button("调整分工").click()
        inspect(f"adjust-{width}",True)
        close_case()
        for mode in ["owner","reader","long","loading","error","conflict","lost","busy"]:
            open_case(mode)
            if mode in ["reader","owner"]:
                expect(button("修订复盘")).to_have_count(0)
                expect(button("验证通过")).to_have_count(0)
                expect(button("提交进度")).to_have_count(int(mode=="owner"))
            if mode in ["conflict","lost","busy"]:
                button("记录进展").click()
                if mode!="busy":
                    page.get_by_label("进展说明").fill("已降级")
                    page.locator("footer").get_by_text("记录进展").click()
                    expect(page.get_by_role("alert")).to_be_focused()
                    expect(page.get_by_label("进展说明")).to_have_value("已降级")
                else:
                    expect(button("返回")).to_be_disabled()
            inspect(f"{mode}-{width}",True)
            if mode=="error":
                button("重试").click()
                expect(button("修订复盘")).to_be_visible()
            if mode!="busy":
                close_case()
        print(width, "dark" if dark else "light", "passed")
    assert not errors, errors[:3]
    chrome.close()
