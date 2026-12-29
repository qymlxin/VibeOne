"""Check the independent #feishu-questions study after prototype:build. Screenshots are optional."""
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
        overflow = page.locator(".dialog,.form-fields,.rp-list,.rp-root,.reply-evidence,.fq-fields,.fq-private,.fq-direct,.feedback-preview").evaluate_all(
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


    page.goto((study / "preview.html").as_uri() + "#feishu-questions")
    feedback=button("业务反馈")
    target=modal.get_by_label("发送到",exact=True)
    kind=modal.get_by_label("反馈内容",exact=True)
    internal=modal.get_by_label("内部澄清题",exact=True)
    template=modal.get_by_label("对外问法",exact=True)
    public=modal.locator(".feedback-preview")
    accept=modal.get_by_role("checkbox")
    send=button("确认发送")
    row=modal.locator('.rp-list button')
    pick=modal.get_by_label("待澄清问题",exact=True)

    def press(control):
        control.focus()
        page.keyboard.press("Enter")

    def start():
        press(feedback)
        kind.select_option("ask")

    def verify_public_review(tag):
        expect(modal.locator(".fq-target bdi")).to_have_text(target.locator("option:checked").inner_text())
        expect(public).to_contain_text("群内请同时 @ 本机器人")
        expect(public).not_to_contain_text("oc_")
        expect(public).not_to_contain_text("om_")
        assert modal.locator('.fq-preview').evaluate("""n=>{
            const b=n.getBoundingClientRect(), s=n.closest('.form-fields').getBoundingClientRect()
            return b.top>=s.top-1&&b.bottom<=s.bottom+1
        }"""),tag

    def close():
        page.keyboard.press("Escape")
        expect(modal).to_have_count(0)

    for width in [1440,930,390,320]:
        for dark in [False,True]:
            tag=f'{width}-{"dark" if dark else "light"}'
            page.set_viewport_size({"width":width,"height":860 if width>420 else 736})
            page.reload()
            if dark:
                button("切换主题").click()
            state.select_option("长题")
            start()
            expect(modal).to_contain_text("正在核对未解决")
            expect(internal).to_have_value("")
            expect(template).to_have_count(0)
            expect(accept).to_have_count(0)
            internal.select_option('Q-2')
            expect(template).to_have_value("")
            expect(modal.locator(".fq-private")).to_contain_text("内部未公开")
            expect(public).to_have_count(0)
            template.select_option("time")
            expect(public).to_contain_text("Q-2")
            expect(public).to_contain_text("跨日或跨月")
            expect(public).not_to_contain_text("内部未公开")
            expect(send).to_be_disabled()
            verify_public_review(tag)
            inspect("long-"+tag)
            accept.check()
            expect(send).to_be_enabled()
            template.select_option("access")
            expect(accept).not_to_be_checked()
            accept.check()
            internal.select_option("Q-1")
            expect(accept).to_have_count(0)
            expect(public).to_have_count(0)
            expect(template).to_have_value("")
            template.select_option("format")
            accept.check()
            target.select_option("github")
            expect(kind).to_have_value("progress")
            expect(kind.locator('[value=ask]')).to_have_count(0)
            expect(internal).to_have_count(0)
            close()
            expect(feedback).to_be_focused()
            state.select_option("正常")
            start()
            internal.select_option("Q-2")
            internal.focus()
            page.keyboard.press("Tab")
            expect(template).to_be_focused()
            template.select_option("time")
            expect(public).to_contain_text("Q-2")
            page.keyboard.press("Tab")
            expect(accept).to_be_focused()
            page.keyboard.press("Space")
            expect(send).to_be_enabled()
            verify_public_review(tag)
            inspect("ready-"+tag)
            press(send)
            expect(button("发送中…")).to_be_disabled()
            expect(modal).to_contain_text("已留存直接回复凭据")
            expect(accept).to_have_count(0)
            inspect("receipt-"+tag)
            close()
            press(button("业务回复"))
            expect(row).to_contain_text("直接回复 Q-2")
            inspect("queue-"+tag)
            press(row)
            expect(modal.locator(".fq-direct")).to_contain_text("直接回复 Q-2")
            expect(modal.locator(".fq-direct")).to_contain_text("跨日或跨月")
            expect(pick).to_have_value("")
            expect(modal.get_by_role("textbox")).to_have_value("")
            inspect("answer-"+tag)
            close()
            state.select_option("无凭据")
            press(button("业务回复"))
            expect(row).not_to_contain_text("直接回复")
            press(row)
            expect(modal.locator('.fq-direct')).to_have_count(0)
            close()
            if width in (320,1440):
                state.select_option("待核实")
                start()
                internal.select_option('Q-2')
                template.select_option('scope')
                expect(modal).to_contain_text("结果待核对")
                expect(send).to_have_count(0)
                expect(accept).to_have_count(0)
                inspect("blocked-"+tag)
                close()
                state.select_option("空白")
                start()
                expect(modal).to_contain_text("暂无开放问题")
                expect(send).to_have_count(0)
                close()
                state.select_option("失败")
                start()
                expect(modal.get_by_role("alert")).to_contain_text("暂时无法读取")
                inspect("error-"+tag)
                press(button("重新读取问题"))
                expect(internal).to_have_value("")
                close()
            print("PASS",tag)
    assert not errors,errors
    chrome.close()
