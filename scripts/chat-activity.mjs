import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyActivity(env) {
  return scenario(env, async ({ api, command, poll, finish, page, click, login, fits }) => {
    const sid = await command({
      type: 'session.create',
      title: '网关变更计划',
      agentIds: ['steward'],
    })
    const start = async (text) => {
      const id = await command({ type: 'turn.send', id: sid, text })
      const job = await poll()
      expect(job.id).toBe(id)
      return job
    }
    const steps = [
      { kind: 'notice', text: 'Codex' },
      { kind: 'plan', text: '计划 · 2/3' },
      { kind: 'tool', text: '命令已完成' },
      { kind: 'tool', text: '文件变更已完成 · 修改 2' },
      { kind: 'tool', text: '命令已开始' },
    ]
    const usage = { input: 542, output: 132 }
    await finish(await start('有没有先验证变更的方法？'), {
      steps,
      usage,
      answer: '先在隔离的测试环境中验证路由，然后核对回退方案。',
    })
    const job = await start('帮我看一下变更范围')
    await api('heartbeat', { id: job.id, lease: job.lease, steps }, true)
    await login()
    const first = page.locator('#turn-1'),
      second = page.locator('#turn-2')
    const firstSteps = first.locator('details.step-log')
    const current = second.locator('details.step-log')
    const flag = second.locator('.running-label')
    await expect(flag).toBeInViewport()
    await expect(flag).toHaveClass(/in-view/)
    await expect(flag).toHaveCSS('animation-name', 'none')
    await expect(firstSteps).not.toHaveAttribute('open', '')
    await expect(first).toContainText('输入 542 · 输出 132 tokens')
    await expect(current).toHaveAttribute('open', '')
    await expect(current).toContainText('提交至更新')
    await expect(current.locator('.step-line')).toHaveCount(3)
    await expect(second).toContainText('等待执行节点返回内容')
    await click('显示前 2 项')
    await expect(current.locator('.step-line')).toHaveCount(5)
    await click('仅看最近三项')
    const summary = firstSteps.locator('summary').first()
    await summary.press('Enter')
    await expect(firstSteps.locator('.step-line')).toHaveCount(5)
    await firstSteps.locator('.step-group summary').click()
    await expect(firstSteps.getByText('文件变更已完成', { exact: false })).not.toBeVisible()
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
    await flag.scrollIntoViewIfNeeded()
    await expect(flag).toHaveCSS('animation-name', 'step-pulse')
    await page.setViewportSize({ width: 320, height: 615 })
    await fits()
    await first.locator('.bubble').scrollIntoViewIfNeeded()
    await expect(flag).not.toHaveClass(/in-view/)
    await second.locator('.byline').scrollIntoViewIfNeeded()
    await expect(flag).toHaveClass(/in-view/)
    await fits()
    await finish(job, {
      steps: [...steps.slice(0, -1), { kind: 'tool', text: '命令已完成' }],
      usage,
      answer: '变更清单已就绪。',
    })
    await expect(second).toContainText('变更清单已就绪。', { timeout: 10000 })
    await expect(flag).toHaveCount(0)
    await expect(current).not.toHaveAttribute('open', '')
    await expect(firstSteps).toHaveAttribute('open', '')
    await expect(page.locator('.running-label')).toHaveCount(0)
    await command({ type: 'session.archive', id: sid, value: true })
  })
}
