import { expect } from '@playwright/test'
import { imageFixture } from './chat-fixture.mjs'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyShortcuts(env) {
  return scenario(env, async ({ api, agent, command, page, login, modal, button, click, fits }) => {
    const peer = await agent('claude')
    const member = (await api('space')).agents.find((a) => a.id === peer)
    const id = await command({
      type: 'session.create',
      title: '输入快捷入口',
      agentIds: ['steward', peer],
    })
    await login()
    const input = page.getByLabel('消息', { exact: true })
    const ref = page.getByRole('listbox').getByRole('option', { name: /本地引用/ })
    await input.fill('@ref')
    await expect(ref).toHaveCount(0)
    await input.press('Escape')
    await click('项目插件')
    for (const app of ['协作提纲', '本地引用', '交接片段', '执行提醒']) {
      await click('信任并启用 ' + app)
      await expect(button('停用 ' + app)).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(button('项目插件')).toBeFocused()
    await input.fill('@')
    await page
      .getByRole('listbox', { name: '会话成员' })
      .getByText(member.name, { exact: true })
      .click()
    const receiver = button('选择成员，当前 ' + member.name)
    await expect(receiver).toBeVisible()
    await page.locator('.box input[type=file]').setInputFiles({
      name: 'check.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(imageFixture, 'base64'),
    })
    await expect(button('移除图片 1')).toBeVisible()
    await input.fill('前文 @re 尾文')
    await input.press('End')
    for (let i = 0; i < 3; i++) await input.press('ArrowLeft')
    await input.press('f')
    await expect(ref).toHaveAttribute('aria-selected', 'true')
    await input.press('Enter')
    await expect(modal).toContainText('本地引用')
    await expect(button('插入协作提纲')).toHaveCount(0)
    await click('插入引用')
    await expect(modal.getByRole('alert')).toContainText('请先选择')
    await page.keyboard.press('Escape')
    await expect(input).toHaveValue('前文 @ref 尾文')
    await expect(input).toBeFocused()
    await input.press('End')
    for (let i = 0; i < 3; i++) await input.press('ArrowLeft')
    await input.press('e')
    await ref.click()
    await page.getByLabel('选择文件', { exact: true }).setInputFiles({
      name: 'notes.md',
      mimeType: 'text/plain',
      buffer: Buffer.from('实际片段'),
    })
    await click('预览 notes.md')
    await expect(page.getByLabel('引用预览')).toHaveValue('实际片段')
    await click('插入引用')
    await expect(input).toHaveValue('前文 实际片段 尾文')
    await expect(input).toBeFocused()
    await page.keyboard.insertText('！')
    await expect(input).toHaveValue('前文 实际片段！ 尾文')
    await expect(receiver).toBeVisible()
    await click('移除图片 1')
    await page.setViewportSize({ width: 320, height: 615 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await input.fill('/')
    await expect(page.getByRole('option', { name: /交接片段|执行提醒/ })).toHaveCount(0)
    await fits()
    await input.fill('/提纲')
    await input.press('Tab')
    await expect(button('插入引用')).toHaveCount(0)
    await fits()
    await click('插入协作提纲')
    await expect(input).toHaveValue(/^请先给出协作计划/)
    const large = 'x'.repeat(31980) + ' /brief'
    await input.fill(large)
    await input.press('Enter')
    await click('插入协作提纲')
    await expect(modal.getByRole('alert')).toContainText('32,000')
    await page.keyboard.press('Escape')
    await expect(input).toHaveValue(large)
    await page.setViewportSize({ width: 1280, height: 760 })
    await click('项目插件')
    await click('停用 本地引用')
    await expect(button('信任并启用 本地引用')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(button('项目插件')).toBeFocused()
    await input.fill('@ref')
    await expect(ref).toHaveCount(0)
    await input.press('Enter')
    await expect(input).toHaveValue('@ref')
    expect((await api('space')).sessions.find((s) => s.id === id).turnCount).toBe(0)
    await command({ type: 'session.archive', id, value: true })
  })
}
