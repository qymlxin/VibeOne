"""Exercise the offline acceptance checks using prototype/delivery/preview.html."""
from pathlib import Path
import json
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
        wide = page.locator(".oa-page,.oa-top,.oa-panel,.oa-intro,.oa-split,.oa-history,.oa-actions,.oa-filters,.oa-row,.oa-choices,.oa-build,.oa-page form,.install-tools").evaluate_all(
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

    for width,dark in [(1440,False),(980,True),(760,False),(390,True),(320,False),(320,True)]:
        suffix=str(width)+("-dark" if dark else "")
        page.set_viewport_size({"width":width,"height":840})
        page.goto((study / "preview.html").as_uri()+"#offline-acceptance")
        page.reload()
        if dark:
            button("切换主题").click()
        expect(button("现场验收")).to_have_attribute("aria-pressed","true")
        button("安装配置").click()
        address=page.get_by_label("站点域名",exact=True)
        address.fill("shop.corp.test")
        button("现场验收").click()
        button("进入验收").click()
        expect(field("environment")).to_be_focused()
        field("environment").fill("stage")
        button("进入验收").click()
        expect(field("fingerprint")).to_be_focused()
        button("填写演练参数").click()
        inspect("scope-"+suffix,True)
        button("进入验收").click()
        expect(button("全部 16")).to_be_visible()
        button("阻塞 0").click()
        expect(page.locator(".oa-choices")).to_contain_text("此分类暂无")
        button("全部 16").click()
        target=page.locator('[data-check=operations]')
        target.focus()
        page.keyboard.press("Enter")
        panel=page.locator(".oa-panel")
        expect(panel.locator("h2")).to_be_focused()
        button("记录结果").click()
        result=page.locator(".oa-page select")
        expect(result).to_be_focused()
        result.select_option("blocked")
        field('reviewer').fill("QA-team")
        field('evidence').fill("EV-123")
        button("记录结果").click()
        expect(field('owner')).to_be_focused()
        field('owner').fill('OPS-7')
        field('due').fill('2028-05-01')
        field('reason').fill('预发环境网关路径仍需核对')
        expect(button("下载完整记录")).to_be_disabled()
        button("安装配置").click()
        expect(address).to_have_value("shop.corp.test")
        button("现场验收").click()
        expect(field("owner")).to_have_value("OPS-7")
        inspect("edit-"+suffix,True)
        button("记录结果").click()
        history=page.locator(".oa-history")
        expect(history).to_contain_text("预发环境网关")
        expect(history).to_contain_text("EV-123")
        inspect("history-"+suffix,True)
        with page.expect_download() as pending:
            button("下载完整记录").click()
        saved=pending.value.path()
        assert json.loads(saved.read_text())["exercise"] is True
        result.select_option("passed")
        field("reviewer").fill("OTHER")
        button("放弃编辑").click()
        button("继续编辑").click()
        button("放弃编辑").click()
        button("确认放弃").click()
        result.select_option("passed")
        field("reviewer").fill("QA-8")
        field("evidence").fill("EV-155")
        button("记录结果").click()
        expect(history.locator("article")).to_have_count(2)
        result.select_option("pending")
        field("reviewer").fill("QA-8")
        field("evidence").fill("EV-160")
        field("reason").fill("跨环境复核")
        button("记录结果").click()
        expect(history.locator("article")).to_have_count(3)
        upload=page.locator(".oa-page input[type=file]")
        upload.set_input_files({"name":"wrong.json","mimeType":"application/json","buffer":b'{}'})
        expect(page.locator(".oa-page [role=alert]")).to_contain_text("原内容已保留")
        expect(history.locator("article")).to_have_count(3)
        upload.set_input_files(saved)
        button("保留当前记录").click()
        expect(history.locator("article")).to_have_count(3)
        upload.set_input_files(saved)
        button("确认载入").click()
        button("阻塞 1").click()
        target.click()
        expect(history.locator("article")).to_have_count(1)
        if width<=810:
            button("返回清单").click()
            expect(target).to_be_focused()
        button("更换环境").click()
        button("清空并更换环境").click()
        expect(field("environment")).to_have_value("")
        pending.value.delete()
        print("PASS",suffix)
    assert not errors,errors
    chrome.close()
