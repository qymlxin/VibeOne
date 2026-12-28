import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyCodeReading(env) {
  return scenario(env, async ({ command, poll, finish, login, page, button, click, fits }) => {
    const id = await command({
      type: 'session.create',
      title: '检查网关变更',
      agentIds: ['steward'],
    })
    const patch =
      '@@ -1,2 +1,2 @@\n- release: immediate\n+ release: progressive\n  notes: monitor-latency-before-increasing-traffic-to-a-second-region\n'
    const answer = [
      '检查以下配置',
      '保留回滚步骤。',
      '',
      '~~~diff',
      patch,
      '~~~',
      '',
      '~~~shell',
      'echo ' + String.fromCharCode(0x202e) + 'hello',
      '~~~',
      '',
      '<img src="https://invalid.example/ui">',
      '![test](https://invalid.example/demo)',
      '[danger](javascript:alert(1))',
    ].join('\n')
    await command({ type: 'turn.send', id, text: '发布开关变化有风险吗？' })
    await finish(await poll(), { answer })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            if (window.copied) throw Error('denied')
            window.copied = text
          },
        },
      })
    })
    let contacted = false
    await page.route('https://invalid.example/**', (route) => {
      contacted = true
      return route.abort()
    })
    await login()
    await page.locator('nav').getByText('检查网关变更', { exact: true }).click()
    const md = page.locator('#turn-1 .markdown')
    const blocks = md.locator('.answer-code')
    const first = blocks.first()
    const pre = first.locator('pre')
    await expect(blocks).toHaveCount(2)
    await expect(first.locator('.addition')).toContainText('+ release')
    await expect(first.locator('code')).toHaveText(patch, { useInnerText: false })
    await expect(md.locator('img,a,script,iframe')).toHaveCount(0)
    await expect(button('复制代码').last()).toBeDisabled()
    await expect(blocks.last()).toContainText('隐藏控制字符')
    await expect(blocks.last().locator('code')).toHaveText('echo [U+202E]hello')
    await button('复制').last().click()
    expect(await page.evaluate(() => window.copied)).toBeUndefined()
    await button('复制代码').first().press('Enter')
    await expect(first.getByRole('status')).toHaveText('代码已复制')
    expect(await page.evaluate(() => window.copied)).toBe(patch)
    await button('复制代码').first().click()
    await expect(first.getByRole('status')).toContainText('无法复制')
    await button('收起代码').first().press('Space')
    await expect(pre).toBeHidden()
    await expect(button('代码自动换行').first()).toBeDisabled()
    await click('展开代码')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 320, height: 640 })
    await pre.scrollIntoViewIfNeeded()
    expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    await button('代码自动换行').first().press('Enter')
    await expect(button('代码自动换行').first()).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => pre.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await fits()
    await button('查看原文').press('Enter')
    const source = md.locator('.message-source')
    await expect(source).toBeVisible()
    expect(await source.textContent()).toBe(answer.replace(String.fromCharCode(0x202e), '[U+202E]'))
    await expect(md.locator('img,a,script,iframe')).toHaveCount(0)
    await fits()
    await click('返回排版')
    await expect(source).toHaveCount(0)
    await expect(blocks).toHaveCount(2)
    expect(contacted).toBe(false)
    await command({ type: 'session.archive', id, value: true })
  })
}
