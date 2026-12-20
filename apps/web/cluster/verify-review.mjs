// Exercise the production App, Go routes and PostgreSQL with a loopback worker.
// Only lease messages are simulated. No SDK call or vendor credential is used.
import { chromium, expect } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { withLab } from './lab.mjs'

await withLab(
  async ({ origin, keys, bin, env }) => {
    const directory = fileURLToPath(
      new URL('../../../examples/cluster-plugins/review-assist/', import.meta.url),
    )
    execFileSync(bin, ['stage', directory], { env })
    const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER })
    const errors = []
    async function post(path, token, body) {
      const res = await fetch(origin + path, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'idempotency-key': randomUUID(),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })
      const result = await res.json()
      assert.equal(res.status, 200, result?.message)
      return result
    }
    const command = (token, body) => post('/api/projects/VO/commands', token, body)
    const machine = (operation, body) => post('/api/runners/VO/' + operation, keys.VO_RUNNER, body)
    const poll = () =>
      machine('poll', { instance: 'loopback', readOnly: true, engines: ['codex', 'claude'] })
    const page = await browser.newPage({
      viewport: { width: 1380, height: 950 },
      reducedMotion: 'reduce',
    })
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(7500)
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    const detail = origin + '/#/VO/work/VO-1/overview'
    const center = origin + '/#/VO/integrations'
    const panel = page.locator('.ext-panel')
    try {
      await command(keys.VO_PM, {
        type: 'requirement.create',
        items: [],
        value: {
          title: '导出完成后通知申请人',
          description: '异步导出后仅通知提交人。',
          priority: 1,
          owner: 'PM',
          criteria: ['成功事件重复投递时，只发出一条通知。'],
        },
      })
      await command(keys.VO_PM, { type: 'requirement.confirm', id: 'VO-1', version: 1 })
      await command(keys.VO_DEV, {
        type: 'design.save',
        id: 'VO-1',
        version: 2,
        value: { solution: '按批次去重', validation: '重复通知测试', risks: '并发写入' },
      })
      await command(keys.VO_DEV, {
        type: 'task.save',
        id: 'VO-1',
        version: 3,
        value: {
          title: '消息去重',
          role: 'backend',
          owner: 'DEV',
          dependencies: [],
          criterionIndices: [0],
        },
      })
      await command(keys.VO_DEV, { type: 'review.submit', id: 'VO-1', version: 4 })
      await page.goto(center)
      await page.getByLabel('访问密钥').fill(keys.VO_ADM)
      await click('登录')
      await click('获取插件')
      await expect(page.locator('.ext-inspector')).toContainText('调用模型可能产生费用')
      await page.getByLabel('信任此版本并确认授权').check()
      await click('安装并启用')
      await expect(page.getByRole('button', { name: '停用', exact: true })).toBeVisible()
      await page.goto(detail)
      await expect(panel).toContainText('执行器离线')
      assert.equal(await poll(), null)
      await click('刷新状态')
      await expect(panel).toContainText('今日剩余 3 / 3')
      if (process.env.VIBEONE_REVIEW_SCREENSHOTS)
        await expect(page.getByText('安装并启用成功', { exact: true })).toHaveCount(0)
      for (const [width, mode] of [
        [1380, 'light'],
        [320, 'dark'],
      ]) {
        await page.setViewportSize({ width, height: width === 320 ? 1120 : 930 })
        await page.evaluate((t) => (document.documentElement.dataset.theme = t), mode)
        await panel.scrollIntoViewIfNeeded()
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        const dir = process.env.VIBEONE_REVIEW_SCREENSHOTS
        if (dir) await page.screenshot({ path: join(dir, 'review-' + width + '.png') })
      }
      await page.setViewportSize({ width: 1380, height: 900 })
      page.once('dialog', (dialog) => dialog.dismiss())
      await click('请 Codex 评审')
      await expect(panel).toContainText('今日剩余 3 / 3')
      assert.equal(await poll(), null)
      page.once('dialog', (dialog) => dialog.accept())
      await click('请 Claude Code 评审')
      await expect(panel).toContainText('排队中')
      await click('取消评审')
      await expect(panel).toContainText('已取消')
      assert.equal(await poll(), null)
      page.once('dialog', (dialog) => dialog.accept())
      await click('请 Codex 评审')
      await expect(panel).toContainText('排队中')
      const job = await poll()
      assert.equal(job.engine, 'codex')
      assert.equal(job.role, 'reviewer')
      assert.equal(job.requirement, 'VO-1')
      await machine('finish', {
        id: job.id,
        lease: job.lease,
        steps: [],
        completion: {
          status: 'succeeded',
          result: {
            summary: '建议增加并发重试测试。<b>仅供人工核对</b>',
            checkpoint: { base: 'a'.repeat(40), tree: 'b'.repeat(40), files: 1 },
          },
        },
      })
      await click('刷新状态')
      await expect(panel).toContainText('今日剩余 2 / 3')
      await expect(panel).toContainText('<b>仅供人工核对</b>')
      await expect(panel.locator('b')).toHaveCount(0)
      const check = await fetch(origin + '/api/projects/VO/requirements/VO-1', {
        headers: { authorization: 'Bearer ' + keys.VO_QA },
      })
      assert.equal((await check.json()).item.stage, 'review')
      await page.goto(center)
      await click('停用')
      await expect(page.getByRole('button', { name: '启用', exact: true })).toBeVisible()
      await page.goto(detail)
      await expect(page.getByText('需求信息', { exact: true })).toBeVisible()
      await expect(panel).toHaveCount(0)
      assert.deepEqual(errors, [])
      console.log(
        'Review App passed offline, consent, queue, cancellation, read-only advice, mobile and disable',
      )
    } finally {
      await browser.close()
    }
  },
  { review: true },
)
