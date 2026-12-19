import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { testKey, sampleBrief, checkpoint } from '../tests/fixtures.ts'
import { workerPlan } from '../packages/contracts/worker-setup.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

async function enter(page: Page, who: 'ADMIN' | 'VIEWER') {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/ENGINE/' + (who === 'ADMIN' ? 'runs' : 'worker'))
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_WORKER_' + who))
  await click('登录')
  await expect(page.getByRole('main')).toBeVisible()
}
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  expect(
    await page.locator('.worker-setup').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy()
  const result = await new AxeBuilder({ page }).include('.worker-setup').analyze()
  expect(
    result.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}
test('the reviewed browser plan commissions a real isolated worker check without registering it or making a model call', async ({
  page,
  request,
}, info) => {
  const { click, button } = desk(page)
  let broken = false
  await page.route('**/api/projects/ENGINE/worker-setup', (route) =>
    broken ? route.abort() : route.continue(),
  )
  await enter(page, 'ADMIN')
  await button('执行器接入').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('h1')).toHaveText('执行器接入')
  await expect(page.locator('.worker-status')).toHaveText(['未在线', '策略未开放'])
  const codex = page.getByLabel('Codex', { exact: true })
  await expect(page.getByLabel('Claude Code', { exact: true })).toBeDisabled()
  const save = button('下载接入文件')
  await expect(save).toBeDisabled()
  await codex.focus()
  await page.keyboard.press('Space')
  await expect(save).toBeEnabled()
  broken = true
  await click('刷新状态')
  await expect(page.getByRole('alert').first()).toContainText('刷新失败')
  await expect(save).toBeDisabled()
  broken = false
  await click('重试')
  await expect(codex).toBeChecked()
  await expect(save).toBeEnabled()
  const pending = page.waitForEvent('download')
  await save.click()
  const download = await pending
  const file = await download.path()
  expect(download.suggestedFilename()).toBe('ENGINE.worker.json')
  expect(workerPlan.parse(JSON.parse(readFileSync(file, 'utf8')))).toEqual({
    format: 'io.vibeone.worker.v1',
    origin: privateUrl,
    project: 'ENGINE',
    demo: false,
    readOnly: true,
    engines: ['codex'],
  })
  const root = mkdtempSync(join(tmpdir(), 'vo-commission-'))
  try {
    const repo = join(root, 'repo')
    mkdirSync(repo)
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'core.hooksPath=/dev/null',
          '-c',
          'user.name=VibeOne Test',
          '-c',
          'user.email=test@example.org',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { cwd: repo },
      )
    git('init', '-q')
    git('commit', '--allow-empty', '-qm', 'start')
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      ['--experimental-strip-types', 'apps/runner/main.ts', '--probe', '--from', file],
      {
        timeout: 15_000,
        env: {
          PATH: process.env.PATH,
          VIBEONE_ORIGIN: privateUrl,
          VIBEONE_PROJECT: 'ENGINE',
          VIBEONE_RUNNER_TOKEN: testKey('ENGINE_RUNNER_KEY'),
          VIBEONE_REPOSITORY: repo,
          VIBEONE_CHECKOUTS: join(root, 'work'),
          OPENAI_API_KEY: 'test-only-never-contact-provider',
        },
      },
    )
    expect(JSON.parse(stdout)).toEqual({
      project: 'ENGINE',
      engines: ['codex'],
      localCheckout: 'verified',
      shareDiff: false,
      platform: 'verified',
      readOnly: true,
    })
    expect(stdout + stderr).not.toMatch(/ENGINE_RUNNER|never-contact-provider|vo-commission-/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  await click('刷新状态')
  await expect(page.locator('.worker-status').first()).toHaveText('未在线')
  // Simulated worker lease traffic exercises the existing HTTP boundary. This is not a provider invocation.
  const runner = '/api/runners/ENGINE/'
  const commands = '/api/projects/ENGINE/commands'
  async function post(path: string, data: object) {
    const res = await request.post(privateUrl + path, {
      headers: {
        authorization:
          'Bearer ' + testKey(path === commands ? 'USER_WORKER_ADMIN' : 'ENGINE_RUNNER_KEY'),
        'idempotency-key': randomUUID(),
      },
      data,
    })
    expect(res.status()).toBe(200)
    return res.json()
  }
  const poll = () =>
    post(runner + 'poll', { instance: 'fixture', engines: ['codex'], readOnly: true })
  expect(await poll()).toBeNull()
  const { id } = await post(commands, {
    type: 'requirement.create',
    items: [],
    value: { ...sampleBrief, owner: 'worker_admin' },
  })
  await post(commands, { type: 'run.queue', id, version: 1, role: 'analyst', engine: 'codex' })
  const job = await poll()
  const { title, description, criteria } = sampleBrief
  expect(
    await post(runner + 'finish', {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: {
        status: 'succeeded',
        result: {
          checkpoint,
          summary: 'Fixture summary',
          brief: { title, description, criteria },
          usage: { input: 13, output: 8 },
        },
      },
    }),
  ).toEqual({ status: 'succeeded' })
  await click('刷新状态')
  await expect(page.locator('.worker-status').first()).toHaveText('执行器在线')
  await expect(page.locator('.worker-success')).toContainText(id)
  await fits(page)
  await page.screenshot({ path: info.outputPath('commission.png') })
  await page.setViewportSize({ width: 320, height: 748 })
  await fits(page)
  await page.locator('.worker-success button').click()
  await expect(page).toHaveURL(new RegExp('/work/' + id + '/agents$'))
})
test('viewers never request the operator report and demo downloads are inert', async ({
  page,
}, info) => {
  const calls: string[] = []
  page.on('request', (req) => {
    if (req.url().endsWith('/ENGINE/worker-setup')) calls.push(req.method())
  })
  await enter(page, 'VIEWER')
  await expect(page.getByRole('main')).toContainText('仅管理员可以接入项目执行器')
  expect(calls).toEqual([])
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/#/VO/worker')
  await expect(page.locator('.worker-status')).toHaveText(['未配置', '未配置'])
  await page.getByLabel('Claude Code', { exact: true }).check()
  const pending = page.waitForEvent('download')
  await desk(page).click('下载演示样例')
  const file = await (await pending).path()
  const sample = workerPlan.parse(JSON.parse(readFileSync(file, 'utf8')))
  expect(sample.demo).toBeTruthy()
  expect(sample.engines).toEqual(['claude'])
  await fits(page)
  await page.screenshot({ path: info.outputPath('commission-demo.png') })
  await desk(page).click('配置接入')
  await expect(page.locator('h1')).toHaveText('接入配置')
})
