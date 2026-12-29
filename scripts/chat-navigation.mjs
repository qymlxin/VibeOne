import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyNavigation(env) {
  return scenario(env, async ({ api, page, agent, command, button, click, login, modal, fits }) => {
    const a = await agent('claude')
    const solo = await command({
      type: 'session.create',
      title: '发布前检查',
      agentIds: ['steward'],
    })
    const group = await command({
      type: 'session.create',
      title: '支付网关 · 接口规范',
      agentIds: ['steward', a],
    })
    await command({ type: 'session.pin', id: solo, value: true })
    await login()
    const nav = page.getByRole('navigation', { name: '项目导航' })
    const item = (name) => nav.getByText(name, { exact: true })
    await item('发布前检查').click()
    await click('群聊')
    await expect(item('发布前检查')).toHaveCount(0)
    await item('支付网关 · 接口规范').click()
    await click('单聊')
    await expect(item('支付网关 · 接口规范')).toHaveCount(0)
    await nav.getByRole('button', { name: '全部', exact: true }).click()
    await expect(item('发布前检查')).toBeVisible()
    await fits()
    const input = page.getByLabel('消息', { exact: true })
    await input.fill('已存内容')
    await page.getByLabel('推理强度').selectOption('medium')
    await click('使用模板 排查错误')
    await expect(input).toHaveValue(/^已存内容\n.*复现步骤/)
    await expect(input).toBeFocused()
    await expect(page.getByLabel('推理强度')).toHaveValue('medium')
    await expect(page.locator('.starter-engine')).toContainText('中强度')
    await click('成员目录')
    await expect(button('团队预设')).toBeVisible()
    await click('对话列表')
    await page.keyboard.press('Control+b')
    await expect(button('打开导航')).toBeVisible()
    await expect(button('成员目录')).toBeVisible()
    await page.keyboard.press('Control+b')
    await expect(item('发布前检查')).toBeVisible()
    await page.keyboard.press('Control+f')
    await expect(modal.getByRole('searchbox')).toBeFocused()
    await page.keyboard.press('Escape')
    await click('对话详情')
    await expect(button('关闭详情')).toBeVisible()
    await fits()
    await click('关闭详情')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 1040, height: 680 })
    await expect(nav).toBeVisible()
    await fits()
    await page.setViewportSize({ width: 320, height: 615 })
    await click('打开导航')
    await item('发布前检查').waitFor()
    await fits()
    await item('发布前检查').click()
    await expect(modal).toHaveCount(0)
    await expect(page.locator('header .caption')).toHaveText('发布前检查')
    await fits()
    const space = await api('space')
    expect(space.sessions.find((s) => s.id === group).turnCount).toBe(0)
    for (const id of [solo, group]) await command({ type: 'session.archive', id, value: true })
    await login()
    const intro = page.getByLabel('起步草稿')
    const start = page.locator('.starter').getByRole('button', { name: '新建对话' })
    await expect(button('打开本机工具')).toHaveCount(0)
    await expect(page.locator('.starter-prompts button')).toHaveCount(4)
    await intro.fill('文'.repeat(10667))
    await expect(start).toBeDisabled()
    await expect(page.getByRole('alert')).toContainText('32,000')
    await intro.press('Control+Enter')
    await expect(modal).toHaveCount(0)
    const full = 'x'.repeat(32000)
    await intro.fill(full)
    await click('使用模板 读懂代码')
    await expect(page.getByRole('alert')).toContainText('已保留原文')
    expect(await intro.inputValue()).toBe(full)
    const marker = '本机起步草稿-rolling-input'
    const posts = []
    page.on('request', (request) => {
      if (request.method() === 'POST') posts.push(request.postData() || '')
    })
    await intro.fill(marker)
    await intro.press('Enter')
    await intro.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
    await expect(modal).toHaveCount(0)
    await expect(intro).toHaveValue(marker + '\n')
    await click('使用模板 梳理需求')
    await expect(intro).toBeFocused()
    await expect(intro).toHaveValue(/rolling-input\n.*用户故事/)
    await fits()
    await intro.press('Control+Enter')
    await expect(modal).toContainText('用户故事')
    await page.keyboard.press('Escape')
    await expect(intro).toBeFocused()
    await click('使用模板 审查变更')
    const text = await intro.inputValue()
    expect(text).toContain('用户故事')
    expect(text).toContain('只读评审')
    expect(posts).toEqual([])
    await start.click()
    await modal.getByLabel('对话名称').fill('起步模板验证')
    await page.route('**/v1/projects/VO/commands', (route) => route.fulfill({ status: 409 }), {
      times: 1,
    })
    await click('创建对话')
    await expect(modal.getByRole('alert')).toBeVisible()
    // Select the editor as soon as the failed dialog unmounts. A delayed
    // focus restore must not redirect the Enter key to the old trigger.
    await intro.evaluate((field) => {
      const observer = new MutationObserver(() => {
        if (document.querySelector('[role="dialog"]')) return
        observer.disconnect()
        field.focus()
      })
      observer.observe(document.body, { childList: true, subtree: true })
    })
    await page.keyboard.press('Escape')
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    await expect(intro).toBeFocused()
    await expect(intro).toHaveValue(text)
    await intro.press('Meta+Enter')
    await modal.getByLabel('对话名称').fill('起步模板验证')
    await click('创建对话')
    await expect(input).toHaveValue(text)
    expect(posts.every((body) => !body.includes(marker))).toBe(true)
    expect(
      await page.evaluate(
        (marker) =>
          [localStorage, sessionStorage].some((store) => JSON.stringify(store).includes(marker)),
        marker,
      ),
    ).toBe(false)
    const composed = (await api('space')).sessions.find((s) => s.title === '起步模板验证')
    expect(composed.turnCount).toBe(0)
    await click('管理对话')
    await click('归档对话')
    await expect(intro).toHaveValue('')
    await expect(start).toBeEnabled()
  })
}
