"""Build preview.html first. Use a local Playwright installation with Chrome."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

url = Path(__file__).with_name("preview.html").resolve().as_uri()
errors = []

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 1440, "height": 936})
    page.set_default_timeout(3000)
    page.on("pageerror", lambda error: errors.append(str(error)))

    def visit(anchor=""):
        page.goto(url + anchor)
        page.reload(wait_until="networkidle")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def fit():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert page.locator(".rail").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        for avatar in page.locator(".avatar:visible").all():
            box = avatar.bounding_box()
            assert abs(box["width"] - box["height"]) < 1

    visit()
    for width in (1440, 1280, 1024, 870, 768, 390, 320):
        page.set_viewport_size({"width": width, "height": 865})
        if width == 390:
            page.locator(".item").first.click()
        fit()
    page.set_viewport_size({"width": 1280, "height": 800})
    button("切换主题").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    button("继续开发").click()
    expect(page.locator(".subpage > h2")).to_have_text("任务")
    button("关注").click()
    button("已关注").click()
    expect(page.locator(".item")).to_have_count(1)
    button("全部").click()
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("/")
    search = page.get_by_placeholder("搜索标题或编号")
    expect(search).to_be_focused()
    search.fill("no-such-item")
    expect(page.get_by_text("没有匹配的需求")).to_be_visible()
    search.fill("127")
    page.locator(".item").click()
    expect(search).to_have_value("127")
    button("评审方案").click()
    page.get_by_label("处理意见").fill("补充地址校验失败的交互")
    button("退回修改").click()
    expect(page.get_by_text("补充地址校验失败的交互")).to_be_visible()
    expect(page.locator(".meta .status")).to_have_text("方案设计")
    button("收件箱").click()
    page.get_by_role("checkbox").nth(0).check()
    page.get_by_role("checkbox").nth(1).check()
    button("整理为需求 (2)").click()
    assert "Excel" in page.get_by_label("原始背景").input_value()
    page.get_by_label("需求标题").fill("批量导出订单")
    page.get_by_label("验收标准").fill("下载的文件可打开")
    button("创建需求").click()
    expect(page.locator("h1")).to_have_text("批量导出订单")
    button("AI 协作").first.click()
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(button("AI 协作").first).to_be_focused()
    page.set_viewport_size({"width": 390, "height": 844})
    button("返回列表").click()
    button("导航菜单").click()
    button("发布中心").click()
    page.locator(".wide-row").first.click()
    button("查看发布计划").click()
    expect(button("仅预览，未配置流水线")).to_be_disabled()
    page.keyboard.press("Escape")
    visit("#loading")
    expect(page.get_by_role("status")).to_be_visible()
    visit("#error")
    button("重新加载").click()
    expect(page.locator(".item").first).to_be_visible()
    visit("#access")
    page.get_by_label("访问密钥").fill("example")
    button("登录").click()
    expect(page.get_by_role("alert")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    browser.close()
    print("PASS · 7 viewport widths, both themes, keyboard, filters, review, intake, release, loading and recovery")
