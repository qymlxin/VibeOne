// The lab supplies disposable profiles and a synthetic worker, never a provider.
import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyResize(env) {
  return scenario(
    env,
    async ({ command, page, button, click, modal, login, poll, finish, viewer, fits }) => {
      const create = (title) => command({ type: 'session.create', title, agentIds: ['steward'] })
      const other = await create('分栏对照样例')
      await command({ type: 'turn.send', id: other, text: '只读样例' })
      await finish(await poll(), { answer: '对照内容\n'.repeat(90) })
      const main = await create('分栏工作台')
      await command({ type: 'session.pin', id: main, value: true })
      await login()
      const grip = (name) => page.getByRole('separator', { name, exact: true })
      const left = grip('对话列表'),
        right = grip('对话详情'),
        ref = grip('对照阅读')
      const value = async (grip) => Number(await grip.getAttribute('aria-valuenow'))
      const check = (grip, width) => expect(grip).toHaveAttribute('aria-valuenow', String(width))
      const center = async () =>
        expect
          .poll(async () => Math.round((await page.locator('.work').boundingBox()).width))
          .toBeGreaterThanOrEqual(400)
      const key = 'vo:widths:' + JSON.stringify(['alice', 'VO'])
      const read = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key)
      const windowWidth = (width) => page.setViewportSize({ width, height: 720 })
      async function press(grip) {
        const width = await value(grip)
        const bounds = await grip.boundingBox()
        const x = bounds.x + bounds.width / 2
        const dir = grip === left ? 1 : -1
        await page.mouse.move(x, 250)
        await page.mouse.down()
        return async (target, expected = target) => {
          await page.mouse.move(x + dir * (target - width), 250)
          await check(grip, expected)
        }
      }
      async function dragTo(handle, target, expected = target) {
        const move = await press(handle)
        await move(target, expected)
      }
      const draft = page.getByLabel('消息', { exact: true })
      await draft.fill('保留分栏草稿')
      await click('对话详情')
      const panel = page.locator('#vo-details')
      await expect(panel).toBeVisible()
      for (const [handle, min, content] of [
        [left, 200, page.locator('.vo-sessions')],
        [right, 280, panel],
      ]) {
        const old = await value(handle),
          saved = await read()
        const move = await press(handle)
        await move(min / 2, 0)
        await expect(content).toBeHidden()
        await move(min * 0.75)
        await expect(content).toHaveCSS('opacity', '0.5')
        expect(await read()).toEqual(saved)
        await page.keyboard.press('Escape')
        await page.mouse.up()
        await check(handle, old)
        await expect(content).toHaveCSS('opacity', '1')
        expect(await read()).toEqual(saved)
        await dragTo(handle, min / 2 + 1)
        await page.mouse.up()
        await check(handle, min)
        await dragTo(handle, min / 2, 0)
        await page.mouse.up()
        await check(handle, 0)
        await dragTo(handle, min + 24)
        await page.mouse.up()
        await check(handle, min + 24)
        await handle.dblclick()
        await check(handle, 0)
        await handle.dblclick()
        await check(handle, min + 24)
        await handle.press(handle === left ? 'ArrowRight' : 'ArrowLeft')
        await check(handle, min + 48)
        await handle.press('Home')
        await check(handle, 0)
        await handle.press('Enter')
        await check(handle, min + 48)
        await expect(handle).toBeFocused()
      }
      await expect(draft).toHaveValue('保留分栏草稿')
      expect(await read()).toEqual({ navigation: 248, details: 328 })
      for (const cancel of ['pointercancel', 'lostpointercapture', 'blur']) {
        await dragTo(left, 90, 0)
        if (cancel === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
        else await left.dispatchEvent(cancel, { pointerId: 1, isPrimary: true })
        await check(left, 248)
        await page.mouse.up()
        await expect(page.locator('.shell[data-resizing]')).toHaveCount(0)
        expect(await read()).toEqual({ navigation: 248, details: 328 })
      }
      await login()
      await check(left, 248)
      await check(right, 328)
      await dragTo(left, 400)
      await windowWidth(1000)
      await expect(page.locator('.shell[data-resizing]')).toHaveCount(0)
      await page.mouse.up()
      await center()
      await fits()
      await windowWidth(999)
      await expect(right).toHaveCount(0)
      await click('对话详情')
      await expect(modal).toBeVisible()
      await page.keyboard.press('Escape')
      await windowWidth(760)
      await center()
      await windowWidth(1280)
      await check(left, 248)
      await check(right, 328)
      await right.press('End')
      await check(right, 532)
      await center()
      await right.press('Home')
      await left.press('End')
      await check(left, 480)
      await center()
      await dragTo(left, 248)
      await page.mouse.up()
      await dragTo(right, 328)
      await page.mouse.up()
      await page.emulateMedia({ colorScheme: 'dark' })
      async function compare() {
        await click('对照阅读')
        await modal.getByText('分栏对照样例', { exact: true }).click()
        await expect(page.locator('.ref-turn')).toHaveCount(1)
      }
      await compare()
      const reader = page.locator('#vo-reference')
      const list = reader.locator('.ref-list')
      await dragTo(ref, 374)
      await page.mouse.up()
      await list.evaluate((el) => {
        el.scrollTop = 135
      })
      await ref.dblclick()
      await expect(reader).toBeHidden()
      await expect(button('对照阅读')).toHaveAttribute('aria-pressed', 'false')
      await click('对照阅读')
      await expect(reader).toBeVisible()
      await check(ref, 374)
      expect(await list.evaluate((el) => el.scrollTop)).toBe(135)
      const move = await press(ref)
      await move(140, 0)
      await move(320)
      await page.mouse.up()
      await check(ref, 320)
      await click('关闭对照')
      await check(right, 328)
      await compare()
      await check(ref, 320)
      await ref.press('Home')
      await windowWidth(1179)
      await expect(ref).toHaveCount(0)
      await expect(modal).toHaveCount(0)
      await windowWidth(320)
      await expect(page.locator('.vo-splitter')).toHaveCount(0)
      await click('管理对话')
      await compare()
      await expect(modal).toContainText('对照 · 只读')
      await fits()
      await page.keyboard.press('Escape')
      await click('打开导航')
      await expect(modal).toBeVisible()
      await fits()
      await page.keyboard.press('Escape')
      await windowWidth(1280)
      expect(await read()).toEqual({ navigation: 248, details: 328, reference: 320 })
      await click('选择项目')
      await click('实验空间 TEST')
      await check(left, 253)
      await click('成员目录')
      await expect(button('整理成员 管家')).toBeVisible()
      await windowWidth(760)
      await check(left, 215)
      await left.press('ArrowRight')
      await check(left, 239)
      await center()
      await click('选择项目')
      await click('VibeOne VO')
      await check(left, 248)
      await windowWidth(1280)
      await check(right, 328)
      await center()
      expect(await read()).toEqual({ navigation: 248, details: 328, reference: 320 })
      if (viewer) {
        await login(viewer)
        await check(left, 253)
        await left.press('ArrowRight')
        expect(await read()).toEqual({ navigation: 248, details: 328, reference: 320 })
      }
      await page.evaluate(
        (key) =>
          localStorage.setItem(
            key,
            JSON.stringify({ navigation: 99999, details: -10, reference: 'bad' }),
          ),
        key,
      )
      await login()
      await check(left, 253)
      await check(right, 280)
      for (const id of [main, other]) await command({ type: 'session.archive', id, value: true })
    },
  )
}
