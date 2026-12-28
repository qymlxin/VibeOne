"""Check the independent #gitlab-replies study after prototype:build. Screenshots are optional."""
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
        overflow = page.locator(".dialog,.form-fields,.rp-list,.rp-root,.reply-evidence").evaluate_all(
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


    page.goto((study / "preview.html").as_uri() + "#gitlab-replies")
    for width,dark in [(1440,False),(930,True),(390,False),(320,True)]:
        page.set_viewport_size({"width":width,"height":845})
        page.reload(wait_until="networkidle")
        if dark:
            button("切换主题").click()
        opener=button("添加GitLab Issues")
        opener.focus()
        page.keyboard.press("Enter")
        toggle=modal.get_by_role("checkbox",name="接收业务回复")
        confirm=modal.get_by_role("checkbox",name="已确认项目全体成员")
        post=modal.get_by_role("checkbox",name="允许人工回告业务方")
        expect(toggle).not_to_be_checked()
        expect(confirm).to_have_count(0)
        expect(field("replyReader")).to_have_count(0)
        field("projectId").fill("817")
        field("projectUrl").fill("https://code.example/shop/orders")
        inspect(f"opt-in-{width}")
        toggle.focus()
        page.keyboard.press("Space")
        page.keyboard.press("Tab")
        expect(field("replyReader")).to_be_focused()
        expect(confirm).not_to_be_checked()
        expect(field("replyService")).to_have_count(0)
        expect(modal.locator('[name*="token"],[name*="secret"]')).to_have_count(0)
        field("replyReader").fill("604")
        field("replyAuthors").fill("604\n813")
        button("加入方案").click()
        alert=modal.get_by_role("alert")
        expect(alert).to_be_focused()
        expect(alert).to_contain_text("不同账号")
        field("replyAuthors").fill("812\n813")
        button("加入方案").click()
        expect(alert).to_contain_text("项目全体成员")
        inspect(f"error-{width}")
        confirm.check()
        post.check()
        expect(confirm).not_to_be_checked()
        button("加入方案").click()
        expect(field("replyService")).to_be_focused()
        field("replyService").fill("608")
        confirm.check()
        field("projectId").fill("818")
        expect(confirm).not_to_be_checked()
        confirm.check()
        confirm.focus()
        inspect(f"accounts-{width}")
        toggle.uncheck()
        expect(field("replyAuthors")).to_have_count(0)
        expect(confirm).to_have_count(0)
        toggle.check()
        expect(confirm).not_to_be_checked()
        field("replyAuthors").fill("812\n813")
        field("replyReader").fill("604")
        field("replyService").fill("608")
        confirm.check()
        button("加入方案").click()
        expect(modal).to_have_count(0)
        expect(page.get_by_text("已加入方案，待核对 1 项。")).to_be_visible()
        entry=page.locator(".replies-button")
        entry.focus()
        page.keyboard.press("Enter")
        expect(modal).to_contain_text("正在读取回复")
        row=page.locator(".rp-list button")
        expect(row).to_have_count(1)
        expect(row).to_contain_text("GitLab")
        inspect(f"queue-{width}")
        row.focus()
        page.keyboard.press("Enter")
        expect(button("返回列表")).to_be_focused()
        expect(modal).to_contain_text("GitLab · orders #418")
        link=modal.get_by_role("link", name="查看原评论")
        expect(link).to_have_attribute("href","https://code.example/shop/orders/-/issues/418#note_1101")
        expect(link).to_have_attribute("rel","noreferrer")
        expect(page.get_by_label("业务结论或排除原因")).to_have_value("")
        inspect(f"detail-{width}")
        button("返回列表").click()
        expect(row).to_be_focused()
        page.keyboard.press("Escape")
        expect(entry).to_be_focused()
        for mode in ["empty","broken","long"]:
            state.select_option(mode)
            entry.click()
            if mode=="empty":
                expect(modal).to_contain_text("没有待处理的回复")
            elif mode=="broken":
                expect(button("重试")).to_be_focused()
                button("重试").click()
                expect(row).to_have_count(1)
            else:
                row.click()
                expect(modal.locator(".reply-evidence script")).to_have_count(0)
                expect(modal.locator(".reply-evidence")).to_contain_text("<script>test</script>")
                inspect(f"long-{width}")
            page.keyboard.press("Escape")
    assert not errors,errors
    chrome.close()
    print("GitLab reply study passed four widths, light and dark, keyboard, authorization checks, loading, error, retry, empty and scoped Axe.")
