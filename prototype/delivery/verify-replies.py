"""Build preview.html first. An optional argument names a folder for inspection screenshots."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright, expect

study = Path(__file__).parent.resolve()
url = (study / "preview.html").as_uri() + "#source-replies"
shots = Path(sys.argv[1]) if len(sys.argv) > 1 else None
errors = []
if shots:
    shots.mkdir(parents=True, exist_ok=True)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page()
    page.set_default_timeout(4000)
    page.add_init_script(path=study.parents[1] / "node_modules/axe-core/axe.min.js")
    page.on("pageerror", lambda err: errors.append(str(err)))
    modal = page.get_by_role("dialog")
    rows = page.locator(".rp-list button")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def layout(tag="", axe=False):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert modal.evaluate("e=>e.scrollWidth<=e.clientWidth+1"), tag
        if shots and tag:
            modal.screenshot(path=shots / (tag + ".png"))
        if axe:
            violations = page.evaluate("""async () => {
                const root = document.querySelector('.rp-root')
                const r = await axe.run(root, { runOnly: {
                  type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa']
                }})
                return r.violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])])
            }""")
            assert not violations, violations

    for width, dark in [(1440,False),(930,True),(390,False),(320,True)]:
        page.set_viewport_size({"width":width,"height":885})
        page.goto(url)
        page.reload(wait_until="networkidle")
        if dark:
            button("切换主题").click()
        entry = page.locator(".replies-button")
        entry.focus()
        page.keyboard.press("Enter")
        expect(page.get_by_text("正在读取回复…")).to_be_visible()
        expect(rows).to_have_count(4)
        layout(f"list-{width}",True)
        rows.first.focus()
        page.keyboard.press("Enter")
        expect(button("返回列表")).to_be_focused()
        layout(f"read-{width}",True)
        page.locator("select[name=question]").select_option("Q-1")
        expect(page.locator(".rp-question")).to_have_text("跨月退款按哪个月份计入？")
        answer = page.get_by_label("业务结论或排除原因")
        expect(answer).to_have_value("")
        answer.fill("按实际退款时间计入当月。")
        button("忽略回复").click()
        expect(page.get_by_label("忽略原因")).to_be_focused()
        expect(page.get_by_label("忽略原因")).to_have_value("")
        button("取消忽略").click()
        expect(answer).to_have_value("按实际退款时间计入当月。")
        button("记录澄清结论").click()
        expect(rows).to_have_count(3)
        expect(button("待处理")).to_be_focused()
        button("已处理").click()
        expect(rows).to_have_count(1)
        rows.first.click()
        expect(page.locator(".rp-decision")).to_contain_text("已采纳 · Q-1")
        expect(page.locator(".rp-decision")).to_contain_text("业务回复 #b182209f")
        expect(page.locator(".clarification-log")).to_contain_text("业务回复 #b182209f")
        layout(f"history-{width}")
        button("返回列表").click()
        expect(rows.first).to_be_focused()
        button("待处理").click()
        expect(rows).to_have_count(3)
        rows.last.click()
        expect(page.locator(".rp-help")).to_contain_text("已撤回")
        expect(button("新建跟进需求")).to_have_count(0)
        button("忽略回复").click()
        page.get_by_label("忽略原因").fill("原范围已撤回")
        button("确认忽略").click()
        expect(rows).to_have_count(2)
        rows.first.click()
        expect(button("记录澄清结论")).to_have_count(0)
        button("新建跟进需求").click()
        expect(page.get_by_label("需求标题")).to_have_value("")
        layout(f"follow-{width}")
        page.keyboard.press("Escape")
        expect(entry).to_be_focused()
        if shots:
            page.locator(".question-review").screenshot(path=shots / f"evidence-{width}.png")
        scoped = button("业务回复")
        scoped.focus()
        page.keyboard.press("Enter")
        expect(modal).to_contain_text("业务回复 · SHOP-132")
        expect(modal).to_contain_text("没有待处理的回复")
        button("已处理").click()
        expect(rows).to_have_count(1)
        page.keyboard.press("Escape")
        expect(scoped).to_be_focused()
        button("添加GitHub Issues").click()
        toggle = page.get_by_role("checkbox",name="接收业务回复")
        expect(toggle).not_to_be_checked()
        toggle.check()
        expect(page.get_by_label("仓库数字 ID",exact=True)).to_be_visible()
        expect(page.get_by_label("允许回复的用户 ID",exact=True)).to_be_visible()
        layout(f"github-{width}")
        button("取消").click()
        button("添加飞书").click()
        toggle.check()
        expect(page.get_by_label("接收回复的会话",exact=True)).to_be_visible()
        layout(f"feishu-{width}")
        button("取消").click()

    page.reload(wait_until="networkidle")
    mode = page.get_by_label("模拟状态")
    for case in ("toast","broken","empty","pages","long","retry","viewer"):
        mode.select_option(case)
        if case == "viewer":
            expect(entry).to_have_count(0)
            break
        if case == "toast":
            expect(page.locator(".toast")).to_have_text("需求已创建")
        entry.click()
        if case == "toast":
            expect(page.locator(".toast")).to_have_count(0)
            rows.nth(1).click()
            button("新建跟进需求").click()
            expect(page.get_by_label("需求标题")).to_be_visible()
        if case == "broken":
            button("重试").click()
            expect(rows).to_have_count(4)
        if case == "empty":
            expect(page.get_by_text("没有待处理的回复")).to_be_visible()
        if case == "pages":
            expect(rows).to_have_count(10)
            button("下一页").click()
            expect(rows).to_have_count(3)
            button("上一页").click()
            expect(rows).to_have_count(10)
        if case == "long":
            rows.first.click()
            expect(page.locator(".reply-evidence p")).to_contain_text("<script>test</script>")
            expect(page.locator(".reply-evidence script")).to_have_count(0)
        if case == "retry":
            rows.first.click()
            page.locator("select[name=question]").select_option("Q-1")
            page.get_by_label("业务结论或排除原因").fill("保留本次输入")
            button("记录澄清结论").click()
            expect(page.get_by_role("alert")).to_contain_text("记录有变化")
            expect(page.get_by_label("业务结论或排除原因")).to_have_value("保留本次输入")
            button("放弃编辑并刷新").click()
            expect(rows).to_have_count(4)
        layout(case)
        page.keyboard.press("Escape")
    assert not errors,errors
    browser.close()
    print("Reply study passed both themes, four widths, keyboard, decisions, follow-up, configuration, retries and scoped Axe.")
