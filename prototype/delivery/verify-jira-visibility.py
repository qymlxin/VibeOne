"""Check the independent #jira-visibility study after prototype:build. Screenshots are optional."""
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

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def inspect(tag, selector="[role=dialog]"):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), tag
        overflow = page.locator(".dialog,.form-fields,.jira-guide,.jira-local,.integration,.wide-row,.connection-caption").evaluate_all(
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


    external = []
    page.on("request", lambda request: external.append(request.url) if request.url.startswith(("https:", "http:")) else None)
    page.goto((study / "preview.html").as_uri() + "#jira-visibility")
    guide = page.locator(".jira-guide")
    toggle = guide.locator("summary")
    command = guide.locator(".jira-local")
    add = button("添加Jira Cloud")
    for width in [1440,930,390,320]:
        for dark in [False,True]:
            tag = f'{width}-{"dark" if dark else "light"}'
            page.set_viewport_size({"width":width,"height":860 if width>420 else 736})
            page.reload()
            if dark:
                button("切换主题").click()
            expect(toggle).to_be_visible()
            expect(command).not_to_be_visible()
            toggle.focus()
            page.keyboard.press("Enter")
            expect(command).to_be_visible()
            expect(command).to_have_text('npm run --silent jira:check -- --dir "$INSTANCE" --project SHOPDEMO2026 --sample "$EVENT"')
            expect(guide).to_contain_text("HTTP 422")
            expect(guide).to_contain_text("issue.fields.security")
            expect(guide.locator("input,textarea,a")).to_have_count(0)
            inspect("expanded-"+tag,".integration")
            page.keyboard.press("Space")
            expect(command).not_to_be_visible()
            expect(toggle).to_be_focused()
            button("切换为查看者").click()
            expect(guide).to_have_count(0)
            button("切换为管理员").click()
            button("模拟停用").click()
            expect(guide).to_have_count(0)
            button("恢复配置").click()
            expect(toggle).to_be_visible()
            add.focus()
            page.keyboard.press("Enter")
            expect(modal).to_contain_text("明确无安全级别")
            expect(modal).to_contain_text("npm run jira:check")
            expect(modal.locator('input[type=file],[name*=secret]')).to_have_count(0)
            feedback = modal.get_by_role("checkbox",name="允许人工回告业务方")
            expect(feedback).not_to_be_checked()
            expect(modal).to_contain_text("https://站点名.atlassian.net")
            expect(modal).not_to_contain_text("本机回环")
            inspect("editor-"+tag)
            page.keyboard.press("Escape")
            expect(modal).to_have_count(0)
            expect(add).to_be_focused()
            page.keyboard.press("Enter")

            def field(name):
                return modal.locator('[name="'+name+'"]')

            for name,value in [("site","http://127.0.0.1:9090"),("projectId","0"),("projectKey","shop"),("label","bad label")]:
                field(name).fill(value)
            notice=modal.get_by_role("alert")
            for name,expected,value in [
                ("site","Jira Cloud 站点地址","https://shop.atlassian.net"),
                ("projectId","正整数","10007"),
                ("projectKey","项目键须","SHOP"),
                ("label","入站标签须","delivery"),
            ]:
                button("加入方案").click()
                expect(notice).to_contain_text(expected)
                expect(notice).to_be_focused()
                expect(feedback).not_to_be_checked()
                if name=="site":
                    inspect("invalid-"+tag)
                field(name).fill(value)
            button("加入方案").click()
            expect(modal).to_have_count(0)
            expect(button("核对方案 1")).to_be_enabled()
            print("PASS",tag)
    assert not external,external
    assert not errors,errors
    chrome.close()
