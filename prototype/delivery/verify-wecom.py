"""Check the independent #wecom study after prototype:build. Screenshots are optional."""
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

    def field(key):
        return modal.locator(f"[name={key}]")

    def inspect(tag, selector="[role=dialog]"):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), tag
        overflow = page.locator(".wc-proof,.wc-notice,.dialog,.form-fields,.intake,.wide-row").evaluate_all(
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

    page.goto((study / "preview.html").as_uri() + "#wecom")
    for width,dark in [(1440,False),(930,True),(390,False),(320,True)]:
        page.set_viewport_size({"width":width,"height":820})
        page.reload(wait_until="networkidle")
        if dark:
            button("切换主题").click()
        for key, phrase in [
            ("pending","正在读取消息"),("empty","待整理收件已清空"),
            ("failed","收件中断"),("ready","已认证"),
            ("missingCorp","缺少企业 ID"),("missingTime","缺少发送时间"),
            ("missingBoth","企业 ID 和发送时间"),("expired","接收时段"),
            ("limited","兼容设置"),("identity","授权范围"),("invalid","格式不符合"),
            ("duplicate","保留首次收件"),("accepted","已收件"),
        ]:
            state.select_option(key)
            expect(page.locator("#wc-sample")).to_contain_text(phrase)
        for key,phrase in [("failed","核对飞书、钉钉或企业微信"),("empty","接入飞书、钉钉或企业微信")]:
            state.select_option(key)
            expect(page.locator(".readiness-fact")).to_contain_text(phrase)
            assert page.locator(".readiness-fact").evaluate("n=>n.clientWidth>=220"), width
            if key=="empty":
                inspect(f"readiness-{width}","#wc-sample")
        state.select_option("accepted")
        picker=page.get_by_label("收件来源")
        picker.select_option("wecom")
        expect(picker).to_have_value("wecom")
        inspect(f"inbox-{width}","#wc-sample")
        message = page.locator("#wc-sample .message").last
        message.focus()
        page.keyboard.press("Enter")
        expect(modal).to_contain_text("未附企业 ID")
        expect(modal).to_contain_text("未附发送时间")
        expect(modal).to_contain_text("接收策略 #b419a02f")
        inspect(f"detail-{width}")
        page.keyboard.press("Escape")
        expect(message).to_be_focused()
        opener=button("添加企业微信")
        opener.focus()
        page.keyboard.press("Enter")
        expect(modal.get_by_role("checkbox")).to_have_count(2)
        expect(modal.locator("[name=secret]")).to_have_count(0)
        corp=modal.get_by_role("checkbox", name="允许缺少企业 ID")
        age=modal.get_by_role("checkbox", name="允许缺少发送时间")
        expect(corp).not_to_be_checked()
        expect(age).not_to_be_checked()
        field("corpId").fill("ww_orders")
        field("botId").fill("aibot_orders")
        button("加入方案").click()
        alert=modal.get_by_role("alert")
        expect(alert).to_contain_text("至少授权")
        expect(alert).to_be_focused()
        field("groups").fill("wr_orders")
        button("加入方案").click()
        expect(alert).to_contain_text("空格")
        field("groups").fill("wr_orders *")
        button("加入方案").click()
        expect(alert).to_contain_text("通配符")
        field("groups").fill("wr_orders chen\nwr_orders luo")
        field("directUsers").fill("aibot_orders")
        button("加入方案").click()
        expect(alert).to_contain_text("机器人自身")
        field("directUsers").fill("lin")
        field("groups").fill("wr_orders chen\nwr_orders luo\n"+"g"*100+" "+"u"*100)
        field("corpId").focus()
        inspect(f"settings-{width}")
        corp.focus()
        page.keyboard.press("Space")
        expect(corp).to_be_checked()
        expect(age).not_to_be_checked()
        age.focus()
        inspect(f"compat-{width}")
        button("加入方案").click()
        expect(modal).not_to_be_visible()
        button("核对方案 1").click()
        expect(page.locator(".connection-review")).to_contain_text("SHOP_WECOM_APP")
        expect(button("下载接入方案")).to_be_disabled()
        inspect(f"review-{width}",".connection-review")
    assert not errors,errors
    chrome.close()
    print("WeCom study passed light/dark, 1440/930/390/320, conditional evidence, keyboard, errors and scoped Axe.")
