import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { reviewProject, createProject } from '../scripts/project-setup.ts'
import { testKey } from '../tests/fixtures.ts'

test('an administrator exports a local template that starts an isolated installation', async ({
  page,
}) => {
  const { click, button, dialog } = desk(page)
  const posted: string[] = []
  await page.goto('/#/VO/integrations')
  await expect(button('新实例向导')).toBeVisible()
  page.on('request', (r) => {
    if (r.method() !== 'GET' || r.url().includes('SETUPLAB'))
      posted.push(r.method() + ' ' + r.url())
  })
  const inspect = async () => {
    for (const width of [960, 590, 390, 320]) {
      await page.setViewportSize({ width, height: 750 })
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    }
    const result = await new AxeBuilder({ page }).include('[role=dialog]').analyze()
    expect(
      result.violations.map((v) => [
        v.id,
        v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary]),
      ]),
    ).toEqual([])
  }
  await button('新实例向导').focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByText('设置试点项目')).toBeVisible()
  await click('下一步')
  await expect(dialog.getByLabel('项目编号')).toBeFocused()
  await dialog.getByLabel('项目编号').fill('setuplab')
  await dialog.getByLabel('项目名称').fill('本机试点')
  await dialog.getByRole('checkbox', { name: '强制页面原型' }).check()
  await inspect()
  await click('下一步')
  await click('添加成员')
  const member = dialog.getByRole('group', { name: '成员 6' })
  await expect(member.getByLabel('账号')).toBeFocused()
  await member.getByLabel('账号').fill('product')
  await member.getByLabel('显示名').fill('分析员')
  await click('下一步')
  await expect(dialog.getByRole('alert')).toContainText('账号重复')
  await member.getByLabel('账号').fill('analyst')
  await inspect()
  await click('下一步')
  for (const label of ['AI 执行器', 'CloudEvents 工单', 'GitHub Issues', '人工回执预发环境'])
    await dialog.getByRole('checkbox', { name: label }).check()
  await dialog.getByLabel('组织名/仓库名').fill('example/orders')
  const stage = dialog.getByLabel('预发健康地址')
  await stage.fill('https://orders.example/ready?token=never')
  await click('下一步')
  await expect(stage).toBeFocused()
  await stage.fill('https://orders.example/ready')
  await inspect()
  await click('下一步')
  await expect(dialog).toContainText('9 份独立凭据')
  await expect(dialog).toContainText('vibeone-SETUPLAB.setup.json')
  await dialog.getByText('查看凭据文件名').click()
  await expect(dialog).toContainText('VIBEONE_MEMBER_ANALYST')
  await inspect()
  const [download] = await Promise.all([page.waitForEvent('download'), click('下载模板')])
  expect(download.suggestedFilename()).toBe('vibeone-SETUPLAB.setup.json')
  const path = await download.path()
  const actual = readFileSync(path, 'utf8')
  expect(actual).not.toContain('never')
  expect(actual).not.toContain('VIBEONE_')
  expect(JSON.parse(actual).services.github).toBe('example/orders')
  expect(posted).toEqual([])
  await page.keyboard.press('Escape')
  await expect(button('新实例向导')).toBeFocused()
  await click('新实例向导')
  await expect(dialog.getByLabel('项目名称')).toHaveValue('')
  await page.keyboard.press('Escape')
  const root = mkdtempSync(join(tmpdir(), 'vibeone-pilot-'))
  const dir = join(root, 'pilot')
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/instance.ts', ...args], {
      encoding: 'utf8',
    })
  try {
    const plan = run('plan', '--from', path)
    expect(plan.status, plan.stderr).toBe(0)
    expect(readdirSync(root)).toEqual([])
    const init = run('init', '--from', path, '--dir', dir)
    expect(init.status, init.stderr).toBe(0)
    const expected = JSON.parse(plan.stdout)
    expect(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'))).toEqual(expected.settings)
    expect(readdirSync(join(dir, 'secrets')).sort()).toEqual(expected.credentialFiles.sort())
    expect(run('check', '--dir', dir).status).toBe(0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a viewer cannot launch the installer and its optional bundle stays unloaded', async ({
  page,
}) => {
  const seen: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('setup-view-')) seen.push(r.url())
  })
  await page.goto(privateUrl + '/#/ONE/integrations')
  const { click, button } = desk(page)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_VIEWER'))
  await click('登录')
  await expect(page.locator('main h1')).toHaveText('集成与插件')
  await expect(button('新实例向导')).toHaveCount(0)
  expect(seen).toEqual([])
})

test('setup form recovers from an unavailable module and switches theme without losing contrast', async ({
  page,
}) => {
  const { click, dialog, button } = desk(page)
  await page.goto('/#/VO/integrations')
  await click('切换主题')
  const modulePath = '**/assets/setup-view-*.js'
  await page.route(modulePath, (route) => route.abort())
  await click('新实例向导')
  await expect(dialog.getByRole('alert')).toContainText('向导加载失败')
  await page.unroute(modulePath)
  await click('重新加载')
  await expect(button('新实例向导')).toBeVisible()
  await click('新实例向导')
  await expect(dialog.getByText('设置试点项目')).toBeVisible()
  expect((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations).toEqual([])
})

test('adding a project requires an explicit choice of shared identities on the reviewed template', async ({
  page,
}, info) => {
  const { click, dialog } = desk(page)
  await page.goto('/#/VO/integrations')
  await click('新实例向导')
  await click('已有实例增设项目')
  await dialog.getByLabel('项目编号').fill('orders')
  await dialog.getByLabel('项目名称').fill('新项目')
  await click('下一步')
  await click('下一步')
  await click('下一步')
  const owner = dialog.getByRole('checkbox', { name: /^沿用 owner / })
  await owner.check()
  await expect(dialog.getByText('沿用 1 个账号 · 新建 4 个账号')).toBeVisible()
  await click('上一步')
  await click('上一步')
  await dialog.getByRole('group', { name: '成员 1' }).getByLabel('显示名').fill('独立管理员')
  await click('下一步')
  await click('下一步')
  await expect(owner).not.toBeChecked()
  await owner.focus()
  await page.keyboard.press('Space')
  await page.setViewportSize({ width: 320, height: 740 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await expect(dialog.getByLabel('部署命令')).toContainText('vibeone-ORDERS.project.json')
  await page.screenshot({ path: info.outputPath('project.png') })
  expect(
    (await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations.map((v) => v.id),
  ).toEqual([])
  const download = page.waitForEvent('download')
  await click('下载项目模板')
  const dl = await download
  expect(dl.suggestedFilename()).toBe('vibeone-ORDERS.project.json')
  const file = await dl.path()
  expect(JSON.parse(readFileSync(file, 'utf8')).reuse).toEqual(['owner'])
  const root = mkdtempSync(join(tmpdir(), 'vo-project-install-'))
  try {
    const directory = join(root, 'existing')
    const paths = initialize({ directory, project: 'ONE', owner: 'Owner', name: 'Home' })
    const overview = reviewProject(directory, file)
    expect(overview.generated.length).toBe(4)
    createProject(directory, file, overview.approval)
    const config = fromFile(paths.config, paths.secrets)
    expect(config.projects.map((p) => p.id)).toEqual(['ONE', 'ORDERS'])
    expect(config.users.map((u) => u.id)).toHaveLength(5)
  } finally {
    await dl.delete()
    rmSync(root, { recursive: true, force: true })
  }
})
