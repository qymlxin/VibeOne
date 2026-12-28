import { expect } from '@playwright/test'
import { imageFixture } from './chat-fixture.mjs'
import { scenario } from './chat-ui-fixture.mjs'

// Emulate old and new peer reports at the browser boundary. Only the space
// projection is changed. Enqueue and acknowledgement use the actual Host.
export function verifyInputOptions(env) {
  return scenario(env, async ({ api, page, command, click, login, modal, fits }) => {
    const id = await command({ type: 'session.create', title: '输入协商', agentIds: ['steward'] })
    const engines = ['codex', 'claude']
    let report = { engines, inputs: ['effort', 'jpeg'] }
    await page.route('**/v1/projects/VO/space', async (r) => {
      const response = await r.fetch()
      const data = await response.json()
      delete data.inputs
      await r.fulfill({ response, json: { ...data, ...report } })
    })
    await login()
    const draft = page.getByLabel('消息', { exact: true })
    const hint = page.locator('.node-warning')
    async function update(next) {
      report = next
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    }
    const section = modal.getByRole('region', { name: '执行节点' })
    await click('设置')
    await expect(section).toContainText('Codex、Claude Code')
    await expect(section).toContainText('推理强度、JPEG 图片')
    await expect(section).toContainText('尚未验证')
    await update({ engines })
    await expect(section).toContainText('旧版 Host 未上报', { timeout: 9000 })
    await update({ engines, inputs: [] })
    await expect(section).toContainText('仅默认文本', { timeout: 9000 })
    await page.setViewportSize({ width: 320, height: 615 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await fits()
    await page.keyboard.press('Escape')
    await draft.fill('保留我选的强度和图片')
    await expect(hint).toHaveCount(0)
    await page.getByLabel('推理强度').selectOption('high')
    await expect(hint).toContainText('推理强度')
    await page
      .locator('.box input[type=file]')
      .setInputFiles({
        name: 'check.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from(imageFixture, 'base64'),
      })
    await expect(hint).toContainText('推理强度、JPEG 图片')
    await update({ engines, inputs: ['effort'] })
    await expect(hint).toContainText('支持JPEG 图片', { timeout: 9000 })
    await expect(hint).not.toContainText('推理强度')
    await update({ engines, inputs: ['effort', 'jpeg'] })
    await expect(hint).toHaveCount(0, { timeout: 9000 })
    await update({ engines: [], inputs: [] })
    await expect(hint).toContainText('推理强度、JPEG 图片', { timeout: 9000 })
    await expect(draft).toHaveValue('保留我选的强度和图片')
    await fits()
    await click('发送')
    await expect(draft).toHaveValue('')
    const [queued] = (await api('sessions/' + id + '?limit=40')).turns
    expect(queued.dispatch).toMatchObject({ images: 1, effort: 'high' })
    expect(queued.status).toBe('queued')
    await command({ type: 'turn.cancel', id: queued.id })
    await command({ type: 'session.archive', id, value: true })
  })
}
