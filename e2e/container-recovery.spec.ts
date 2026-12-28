import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import type { Detail } from '../packages/contracts/views.ts'
import type { Dispatch } from '../packages/contracts/model.ts'
import { host, nextDigest, priorDigest } from '../tests/runtime-fixture.ts'
import { freshUrl } from './urls.ts'

for (const [width, theme, engine] of [
  [1440, 'light', 'Docker'],
  [320, 'dark', 'Podman'],
] as const) {
  test(
    engine + ' interrupted delivery exposes only scoped inspection commands',
    async ({ page }, info) => {
      const attempt = randomUUID()
      const options: {
        id: string
        state: Dispatch['state']
        kind: 'docker' | 'podman' | 'compose'
      } = {
        id: attempt,
        state: width === 320 ? 'uncertain' : 'waiting',
        kind: engine === 'Podman' ? 'podman' : 'docker',
      }
      await page.setViewportSize({ width, height: 875 })
      await page.route('**/api/projects/VO/requirements/VO-121', async (route) => {
        const response = await route.fetch()
        const data: Detail = await response.json()
        const release = data.item.releases.at(-1)!
        release.runtime = { ...host, kind: options.kind, scope: 'registry.example/team/orders' }
        release.change = { current: { digest: priorDigest }, candidate: { digest: nextDigest } }
        release.delivery = 'webhook'
        release.state = options.state === 'failed' ? 'failed' : 'deploying'
        release.attempts = [
          {
            id: options.id,
            state: options.state,
            at: release.at,
            actor: release.createdBy,
            action: 'deploy',
          },
        ]
        await route.fulfill({ response, json: data })
      })
      await page.goto(freshUrl + '/#/VO/work/VO-121/delivery')
      const help = page.locator('details.container-guidance')
      const summary = help.locator('summary')
      await expect(summary).toHaveText(engine + ' 主机对账指引')
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme)
      await expect(help.locator('code').first()).toBeHidden()
      await summary.focus()
      await page.keyboard.press('Enter')
      await expect(summary).toBeFocused()
      await expect(help).toContainText('回滚中断或结果不明请升级处理')
      await expect(help.locator('button,a')).toHaveCount(0)
      await expect(help).not.toContainText('--approve')
      for (const cmd of ['status', 'reconcile']) {
        await page.keyboard.press('Tab')
        await expect(help.locator('code').filter({ hasText: cmd })).toBeFocused()
        expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
          'npm run -s runtime -- ' + cmd + ' "$R" ' + attempt,
        )
      }
      await help.scrollIntoViewIfNeeded()
      expect(await help.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await help.screenshot({ path: info.outputPath('container-help-' + width + '.png') })
      const audit = await new AxeBuilder({ page }).include('details.container-guidance').analyze()
      expect(audit.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
      await summary.focus()
      await page.keyboard.press('Space')
      await expect(help.locator('code').first()).toBeHidden()
      for (const update of [
        { id: 'invalid-id' },
        { id: attempt, kind: 'compose' },
        { kind: 'docker', state: 'failed' },
      ] as const) {
        Object.assign(options, update)
        await page.reload()
        await expect(page.locator('.record > code').filter({ hasText: options.id })).toBeVisible()
        await expect(help).toHaveCount(0)
      }
    },
  )
}
