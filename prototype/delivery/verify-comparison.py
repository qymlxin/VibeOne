"""Check design comparison states and layout in the offline UI study."""
from pathlib import Path
import sys
import re
from playwright.sync_api import sync_playwright, expect

study=Path(__file__).parent.resolve()
shots=Path(sys.argv[1]) if len(sys.argv)>1 else None
if shots:
    shots.mkdir(parents=True,exist_ok=True)

with sync_playwright() as runtime:
    browser=runtime.chromium.launch(channel="chrome",headless=True)
    page=browser.new_page(offline=True,reduced_motion="reduce")
    page.set_default_timeout(3000)
    page.add_init_script(path=study.parents[1]/"node_modules/axe-core/axe.min.js")
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    def button(name):
        return page.get_by_role("button",name=re.compile("^"+re.escape(name)))
    def inspect(tag):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),tag
        wide=page.locator(".dc,.dc-body,.dc-values,.dc-field,.dc-label,.dc-controls,.dc-picker,.dc-summary").evaluate_all(
            "rows=>rows.filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className)")
        assert not wide,[tag,wide]
        findings=page.evaluate("""async()=> (await axe.run(document.querySelector('.dc'),{
            runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
        })).violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])])""")
        assert not findings,[tag,findings]
        if shots:
            page.screenshot(path=shots/(tag+".png"),full_page=True)
    for width,dark in [(1440,False),(1100,True),(760,False),(650,True),(390,False),(320,True),(320,False)]:
        suffix=str(width)+("-dark" if dark else "")
        page.set_viewport_size({"width":width,"height":820})
        page.goto((study/"preview.html").as_uri()+"#design-comparison")
        page.reload()
        if dark:
            button("切换主题").click()
        toggle=button("对比方案")
        expect(toggle).to_have_attribute("aria-expanded","false")
        toggle.focus()
        page.keyboard.press("Enter")
        expect(toggle).to_have_attribute("aria-expanded","true")
        page.keyboard.press("Tab")
        base=page.get_by_label("对比基准版本")
        expect(base).to_be_focused()
        expect(base).to_have_value("1")
        expect(page.locator(".dc-return")).to_contain_text("配送范围")
        lines=page.locator(".dc-line")
        expect(lines).to_have_count(5)
        expect(lines.first.locator(".after mark")).to_have_text("保留优惠和支付选择")
        inspect("all-"+suffix)
        button("任务计划").click()
        expect(lines).to_have_count(3)
        expect(page.locator(".dc-line[data-kind=removed] .after")).to_contain_text("无此项")
        expect(page.locator(".dc-line[data-kind=added] .before")).to_contain_text("无此项")
        inspect("tasks-"+suffix)
        button("原型与验证").click()
        expect(lines).to_have_count(1)
        button("方案说明").click()
        include=page.get_by_role("checkbox",name="包含未变项")
        include.check()
        expect(lines).to_have_count(2)
        base.select_option("2")
        expect(page.locator(".dc-return")).to_have_count(0)
        expect(button("任务计划")).to_be_disabled()
        expect(include).not_to_be_checked()
        expect(page.locator(".dc-empty")).to_contain_text("一致")
        inspect("partial-"+suffix)
        include.check()
        expect(lines).to_have_count(1)
        button("查看基准全文").click()
        picker=page.get_by_label("选择方案版本")
        expect(picker).to_be_focused()
        expect(picker).to_have_value("2")
        expect(toggle).to_have_attribute("aria-expanded","false")
        picker.select_option("1")
        expect(toggle).to_have_count(0)
        assert not errors, errors
        print('PASS',suffix,'design comparison')
    browser.close()
