"""Check the independent #draft-excerpts study after prototype:build. Screenshots are optional."""
from pathlib import Path
import sys
from playwright.sync_api import expect, sync_playwright

study = Path(__file__).parent.resolve()
shots = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if shots:
    shots.mkdir(parents=True, exist_ok=True)

with sync_playwright() as browser:
    chrome = browser.chromium.launch(channel="chrome", headless=True)
    page = chrome.new_page()
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.add_init_script(path=study.parents[1] / "node_modules/axe-core/axe.min.js")
    modal = page.get_by_role("dialog")
    state = page.get_by_label("模拟状态")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def inspect(tag, selector="[role=dialog]"):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), tag
        overflow = page.locator(".dialog,.form-fields,.ex-list,.ex-editor,.ex-copy,.ex-label").evaluate_all(
            "rows=>rows.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)"
        )
        assert not overflow, [tag,overflow]
        if shots:
            page.locator(selector).screenshot(path=shots / f"{tag}.png")
        result = page.evaluate("""async selector=>{
          const report=await axe.run(document.querySelector(selector),{runOnly:{
            type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']
          }})
          return report.violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])])
        }""",selector)
        assert not result,[tag,result]


    page.goto((study / "preview.html").as_uri() + "#draft-excerpts")
    send=button("发送至企业接口")
    consent=modal.get_by_role("checkbox")
    first=button("选择片段 · 第 1 条")
    second=button("选择片段 · 第 2 条")
    editor=modal.locator("textarea")
    sent=modal.locator(".ex-copy")

    def press(locator,key="Enter"):
        locator.focus()
        page.keyboard.press(key)

    def choose(text):
        editor.evaluate("""(el,text)=>{
          const i=el.value.indexOf(text)
          if(i<0) throw Error('missing test text')
          el.setSelectionRange(i,i+text.length)
        }""", text)

    for width in [1440,930,390,320]:
        for dark in [False,True]:
            tag=f'{width}-{"dark" if dark else "light"}'
            page.set_viewport_size({"width":width,"height":850 if width>420 else 712})
            page.reload()
            if dark:
                button("切换主题").click()
            press(button("AI 整理"))
            expect(send).to_be_disabled()
            expect(consent).not_to_be_checked()
            expect(editor).to_have_count(0)
            inspect("review-"+tag)
            press(consent,"Space")
            expect(send).to_be_enabled()
            press(first)
            expect(editor).to_be_focused()
            expect(editor).not_to_be_editable()
            expect(consent).not_to_be_checked()
            expect(consent).to_be_disabled()
            expect(second).to_be_disabled()
            expect(send).to_be_disabled()
            press(button("排除选区"))
            expect(modal.get_by_role("alert")).to_contain_text("先在本地")
            expect(editor).to_be_focused()
            editor.evaluate("el=>el.setSelectionRange(0,0)")
            for _ in range(8):
                page.keyboard.press("Shift+ArrowRight")
            page.keyboard.press("Tab")
            expect(button("仅保留选区")).to_be_focused()
            page.keyboard.press("Tab")
            expect(button("排除选区")).to_be_focused()
            page.keyboard.press("Enter")
            expect(sent.first).to_have_text("〔已省略〕门店经理可导出本店月度账单。")
            choose("内线")
            button("仅保留选区").click()
            expect(modal.get_by_role("alert")).to_contain_text("保留有效文字")
            expect(sent.first).not_to_contain_text("5816")
            inspect("blocked-"+tag)
            button("恢复全文").click()
            expect(sent.first).to_contain_text("5816")
            choose("门店经理可导出本店月度账单。")
            button("仅保留选区").click()
            inspect("edit-"+tag)
            press(button("完成"))
            expect(first).to_be_focused()
            press(second)
            choose("请联系 me@example.org。")
            button("排除选区").click()
            expect(sent.nth(1)).to_have_text("导出时保留退款行。〔已省略〕退款应显示为负数。")
            press(button("完成"))
            expect(second).to_be_focused()
            expect(modal).not_to_contain_text("5816")
            expect(modal).not_to_contain_text("me@example.org")
            press(consent,"Space")
            inspect("chosen-"+tag)
            page.keyboard.press("Escape")
            expect(modal).to_have_count(0)
            expect(button("AI 整理")).to_be_focused()
            press(button("AI 整理"))
            expect(consent).not_to_be_checked()
            expect(modal).not_to_contain_text("5816")
            press(consent,"Space")
            press(send)
            expect(button("正在发送…")).to_be_disabled()
            expect(first).to_be_disabled()
            expect(modal.get_by_role("heading")).to_have_text("建单时的整理草稿")
            expect(sent.first).not_to_contain_text("5816")
            inspect("history-"+tag)
            press(modal.locator("summary"))
            expect(modal.get_by_text("内线",exact=False)).to_be_visible()
            page.keyboard.press("Escape")
            for mock,error in [("地址变化","已变更"),("超长","请缩短"),("失败","核对请求记录")]:
                state.select_option(mock)
                press(button("AI 整理"))
                if mock=="失败":
                    press(consent,"Space")
                    press(send)
                expect(modal.get_by_role("alert")).to_contain_text(error)
                expect(send).to_be_disabled()
                if mock=="超长":
                    inspect("long-"+tag)
                page.keyboard.press("Escape")
            print("PASS",tag)
    assert not errors, errors
    chrome.close()
