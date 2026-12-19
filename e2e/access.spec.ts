import { readFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { Webhook } from 'standardwebhooks'
import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import {
  checkpoint,
  testKey,
  sampleBrief,
  sampleDesign,
  planTasks,
  sampleScreen,
} from '../tests/fixtures.ts'
import { quality, artifact, buildEvent } from '../tests/build-fixture.ts'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { reviewTicket } from '../packages/contracts/review.ts'
import type { WorkOrder } from '../packages/contracts/model.ts'

const project = privateUrl + '/api/projects/ONE'
async function login(page: Page, id: string) {
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await desk(page).click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_' + id.toUpperCase()))
  await desk(page).click('登录')
  await expect(page.locator('.access')).toBeHidden()
  await expect(page.getByRole('main')).toBeVisible()
}
test('sessions hide private content, reject bad keys and enforce read-only permissions after logout', async ({
  page,
}) => {
  const { click, button } = desk(page)
  await page.goto(privateUrl)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill('wrong')
  await click('登录')
  await expect(page.getByRole('alert')).toContainText('无效')
  await login(page, 'product')
  await expect(button('新建')).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-only')
  const cookies = await page.context().cookies()
  expect(cookies.find((c) => c.name.startsWith('vibeone-'))?.httpOnly).toBe(true)
  await page.locator('.account').click()
  await click('退出登录')
  await expect(button('星云集团 · 单点登录')).toBeVisible()
  await login(page, 'viewer')
  await expect(button('新建')).toHaveCount(0)
  await page.getByRole('button', { name: /^收件箱/ }).click()
  await expect(page.getByRole('heading', { name: '收件箱' })).toBeVisible()
  await expect(button('录入消息')).toHaveCount(0)
})
test('choose an official engine, receive an isolated fixture and review a draft before saving', async ({
  page,
  request,
}, testInfo) => {
  const { dialog, button, click, fill, choose, submit } = desk(page)
  const worker = async (kind: string, data: unknown) => {
    const response = await request.post(privateUrl + '/api/runners/ONE/' + kind, {
      data,
      headers: { authorization: 'Bearer ' + testKey('RUNNER_KEY') },
    })
    expect(response.ok()).toBe(true)
    return response
  }
  const handshake = { instance: 'e2e', engines: ['codex', 'claude'] }
  await worker('poll', handshake)
  await page.goto(privateUrl)
  await login(page, 'admin')
  await click('新建')
  await fill('title', '确认周报周期')
  await fill('description', '业务希望按自然周汇总')
  await fill('criteria', '导出成功')
  await submit('创建需求')
  await page.locator('.crumb .outline').click()
  await expect(dialog).toContainText('只读分析')
  await choose('engine', 'claude')
  await submit('提交执行')
  await expect(page.locator('.subpage')).toContainText('排队中')
  const job = (await (await worker('poll', handshake)).json()) as WorkOrder
  expect(job.engine).toBe('claude')
  expect(job.role).toBe('analyst')
  expect(job.prompt).toContain('确认周报周期')
  const brief = {
    title: '按自然周生成周报',
    description: '每周一生成汇总',
    criteria: ['数据覆盖上周一到周日'],
    questions: ['按哪个时区计算？', '是否使用上月数据？'],
  }
  await worker('finish', {
    id: job.id,
    lease: job.lease,
    steps: [{ tag: 'message', text: '模拟执行回传' }],
    completion: {
      status: 'succeeded',
      result: {
        checkpoint: { ...checkpoint, files: 2 },
        changes: ['src/orders.ts', 'README.md'],
        brief,
        summary:
          '**来自测试夹具**\n\n![hidden](https://invalid.example/image) <script>never()</script>',
      },
    },
  })
  await page.reload()
  await expect(page.locator('h1')).toHaveText('确认周报周期')
  await expect(page.locator('.summary')).toContainText('来自测试夹具')
  await expect(page.locator('.summary img,.summary script')).toHaveCount(0)
  const review = page.locator('.checkpoint')
  await expect(review).toContainText('需求累计改动')
  await expect(review.locator('.review-ticket')).toHaveCount(0)
  await review.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(review.locator('.export')).toContainText(
    '--base ' + checkpoint.base + ' --tree ' + checkpoint.tree,
  )
  await page.setViewportSize({ width: 320, height: 780 })
  expect(await review.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  await review.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('checkout.png') })
  await page.setViewportSize({ width: 1440, height: 960 })
  expect((await new AxeBuilder({ page }).include('.checkpoint').analyze()).violations).toEqual([])
  await click('核对需求草稿')
  await expect(dialog.locator('[name=title]')).toHaveValue(brief.title)
  await expect(dialog.getByLabel('本次新增的问题')).toHaveValue(brief.questions.join('\n'))
  await fill('questions', '财务周报使用哪个时区？')
  await submit('保存修改')
  await expect(button('处理澄清')).toBeVisible()
  await expect(page.locator('h1')).toHaveText(brief.title)
  await expect(page.locator('.subpage')).toContainText('此次建议仅供回查')
  await expect(button('核对需求草稿')).toHaveCount(0)
  await page.locator('.crumb .outline').click()
  await choose('engine', 'codex')
  await submit()
  await click('取消执行')
  await submit('确认取消')
  await expect(page.locator('.subpage')).toContainText('已取消')
  await click('处理澄清')
  await expect(dialog).toContainText('财务周报使用哪个时区？')
  await expect(dialog).not.toContainText('是否使用上月数据')
  await fill('note', '上海时间')
  await submit('记录结论')
  await expect(button('确认需求')).toBeVisible()
})
test('stale edits never overwrite the current requirement and failed input remains visible', async ({
  page,
  request,
}) => {
  const { dialog, click, fill } = desk(page)
  const issue = async (data: unknown) => {
    const response = await request.post(project + '/commands', {
      data,
      headers: {
        authorization: 'Bearer ' + testKey('USER_ADMIN'),
        'Idempotency-Key': crypto.randomUUID(),
      },
    })
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const created = await issue({ type: 'requirement.create', value: sampleBrief, items: [] })
  await page.goto(privateUrl + '/#/ONE/work/' + created.id)
  await login(page, 'admin')
  await click('编辑需求')
  await fill('title', '保留我的输入')
  await issue({
    type: 'requirement.update',
    id: created.id,
    version: created.version,
    value: { ...sampleBrief, title: '另一位成员的修改' },
  })
  const changed = page.waitForResponse(
    (res) => res.url().endsWith('commands') && res.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: '保存修改' }).click()
  expect((await changed).status()).toBe(409)
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog.getByRole('alert')).toBeInViewport()
  await expect(dialog.locator('[name=title]')).toHaveValue('保留我的输入')
  await click('取消')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('另一位成员的修改')
})

test('a three-role handoff yields one editable, evidence-gated design and linked tasks', async ({
  page,
  request,
}) => {
  const { dialog, click, fill, choose, submit } = desk(page)
  const post = async (
    path: string,
    data: unknown,
    type: 'USER_ADMIN' | 'RUNNER_KEY' = 'RUNNER_KEY',
  ) => {
    const response = await request.post(privateUrl + path, {
      data,
      headers: { authorization: 'Bearer ' + testKey(type), 'Idempotency-Key': crypto.randomUUID() },
    })
    expect(response.ok()).toBe(true)
    return response
  }
  const issue = async (data: unknown) =>
    (await post('/api/projects/ONE/commands', data, 'USER_ADMIN')).json()
  const created = await issue({
    type: 'requirement.create',
    value: { ...sampleBrief, title: '协作演练' },
    items: [],
  })
  await issue({ type: 'requirement.confirm', id: created.id, version: created.version })
  const poll = () =>
    post('/api/runners/ONE/poll', { instance: 'e2e', engines: ['claude', 'codex'] })
  await poll()
  await page.goto(privateUrl + '/#/ONE/work/' + created.id + '/agents')
  await login(page, 'admin')
  await click('发起 AI 协作')
  await choose('mode', 'sequence')
  await choose('engine', 'codex')
  await expect(dialog.locator('.sequence li')).toHaveCount(3)
  await submit('开始 3 步协作')
  await expect(page.locator('.subpage')).toContainText('排队中')
  const design = { solution: '交互原型', validation: '建议执行窄屏走查', risks: '长文本可能溢出' }
  for (const role of ['designer', 'architect', 'planner']) {
    const job = (await (await poll()).json()) as WorkOrder
    expect(job.role).toBe(role)
    expect(job.engine).toBe('codex')
    if (role !== 'designer') expect(job.prompt).toContain('交互原型')
    const result =
      role === 'planner'
        ? {
            plan: [
              { title: '后端接口', role: 'backend', after: [] },
              { title: '前端对接', role: 'frontend', after: [0] },
            ],
          }
        : {
            design:
              role === 'designer'
                ? { ...design, screens: [sampleScreen] }
                : { ...design, solution: '服务端设计' },
          }
    await post('/api/runners/ONE/finish', {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: { status: 'succeeded', result: { checkpoint, summary: role, ...result } },
    })
  }
  await page.reload()
  await click('核对方案和任务')
  await expect(dialog.locator('[name=solution]')).toHaveValue('交互原型\n\n服务端设计')
  await expect(dialog.locator('[name=validation]')).toHaveValue('')
  await expect(dialog.getByLabel('页面标题')).toHaveValue('选择导出内容')
  await dialog.getByLabel('页面标题').fill('核对待导出订单')
  await dialog.getByRole('button', { name: '保存方案与任务' }).click()
  await expect(dialog.locator('[name=validation]')).toBeFocused()
  await fill('validation', '人工复查交互与接口')
  await expect(dialog.locator('select[name=owners]')).toHaveCount(2)
  await expect(dialog.getByLabel('任务 1 负责人').locator('option')).toHaveCount(2)
  await dialog.getByLabel('任务 1 负责人').selectOption('admin')
  await dialog.getByLabel('任务 2 负责人').selectOption('developer')
  await submit()
  await expect(page.locator('.subpage')).toContainText('人工复查交互与接口')
  await expect(page.locator('.wire-card')).toContainText('核对待导出订单')
  await expect(page.locator('.wire-card')).toContainText('待走查')
  await expect(page.locator('.meta')).toContainText('方案设计')
  await click('查看当前任务')
  await expect(page.locator('.task-detail')).toHaveCount(2)
  await expect(page.locator('.task-detail .person').first()).toContainText('admin')
  await expect(page.locator('.task-detail .person').nth(1)).toContainText('developer')
  await expect(page.locator('.task-detail').last()).toContainText('前置 T-1')
})

test('enterprise sign-in preserves a safe destination and revokes the app session on sign-out', async ({
  page,
}) => {
  const { click, button } = desk(page)
  await page.route('https://login.vibeone.invalid/authorize**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    const callback = new URL(params.get('redirect_uri')!)
    expect(callback.origin).toBe(privateUrl)
    callback.searchParams.set('code', params.get('nonce')!)
    callback.searchParams.set('state', params.get('state')!)
    await route.fulfill({ status: 302, headers: { location: callback.href } })
  })
  await page.goto(privateUrl + '/#/ONE/audit')
  await click('星云集团 · 单点登录')
  await expect(page.locator('h1')).toHaveText('审计日志')
  await expect(page.locator('.account')).toContainText('单点用户')
  await page.locator('.account').click()
  await click('退出登录')
  await expect(button('星云集团 · 单点登录')).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

async function completedTasks(request: APIRequestContext, projectId: string) {
  let revision: { id: string; version: number } | undefined
  async function issue(data: object, actor = 'USER_ADMIN') {
    const res = await request.post(privateUrl + '/api/projects/' + projectId + '/commands', {
      data: { ...revision, ...data },
      headers: {
        authorization: 'Bearer ' + testKey(actor),
        'Idempotency-Key': crypto.randomUUID(),
      },
    })
    expect(res.ok(), await res.text()).toBe(true)
    const { id, version } = await res.json()
    revision = { id, version }
    return revision
  }
  const owner = 'admin'
  const { id } = await issue({
    type: 'requirement.create',
    items: [],
    value: { ...sampleBrief, owner },
  })
  await issue({ type: 'requirement.confirm' })
  await issue({ type: 'design.save', value: sampleDesign })
  await issue({ type: 'task.import', items: planTasks, owner })
  await issue({ type: 'review.submit' })
  await issue({ type: 'review.decide', outcome: 'approve', reason: '方案合理' }, 'USER_REVIEWER')
  for (const taskId of ['T-1', 'T-2'])
    await issue({ type: 'task.move', taskId, status: 'done', evidence: 'PR #55' })
  return { id, issue, version: revision!.version }
}

test('required CI checks explain blocked submission, freeze release identity and reset on rework', async ({
  page,
  request,
}, testInfo) => {
  const { dialog, button, click, fill, submit, approve } = desk(page)
  const { id, version } = await completedTasks(request, 'CI')
  async function report(eventId: string, failed = false) {
    const data = buildEvent(id, version, eventId)
    if (failed) data.data.customData.checks[0]!.status = 'failed'
    const res = await request.post(privateUrl + '/api/hooks/CI/builds', {
      data,
      headers: {
        authorization: 'Bearer ' + testKey(quality.key),
        'content-type': 'application/cloudevents+json',
      },
    })
    expect(res.ok(), await res.text()).toBe(true)
    await page.reload()
  }
  await page.goto(privateUrl + '/#/CI/work/' + id + '/tasks')
  await login(page, 'admin')
  const panel = page.locator('.subpage .build-panel')
  await expect(panel).toContainText('等待 CI 上报此版本')
  await expect(button('提交代码评审')).toBeDisabled()
  await report('failure', true)
  await expect(panel).toContainText('unit · 失败')
  await expect(panel).toContainText('integration · 通过')
  await expect(button('提交代码评审')).toBeDisabled()
  await page.setViewportSize({ width: 360, height: 800 })
  await expect(panel).toBeVisible()
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('ci-mobile.png') })
  await page.setViewportSize({ width: 1440, height: 960 })
  await report('success')
  await expect(panel).toContainText(artifact)
  await expect(button('提交代码评审')).toBeEnabled()
  await page.screenshot({ path: testInfo.outputPath('ci-pass.png') })
  const scan = await new AxeBuilder({ page }).include('.build-panel').analyze()
  expect(scan.violations).toEqual([])
  await click('提交代码评审')
  await expect(dialog).toContainText(artifact)
  await fill('evidence', '已核对 PR #55')
  await submit()
  await expect(panel).toContainText('已冻结')
  await approve('评审代码', '已审查构建')
  await desk(page).check(1, '文件成功打开')
  await desk(page).check(2, '账号信息已隐藏')
  await approve('记录验收', '已完成业务验收')
  await click('创建发布计划')
  const target = dialog.locator('[name="artifact"]')
  await expect(target).toHaveValue(artifact)
  await expect(target).toHaveAttribute('readonly', '')
  await fill('fallback', 'orders:v1')
  await fill('strategy', '分批上线')
  await submit()
  await expect(page.locator('.subpage')).toContainText('构建提交')
  await click('退回开发')
  await fill('reason', '重新核对依赖')
  await submit('确认退回')
  await expect(panel).toContainText('完成全部任务后')
  await expect(panel).not.toContainText(artifact)
  await expect(button('提交代码评审')).toHaveCount(0)
})

test('sign-out clears private content across tabs and stale forms cannot borrow the next login', async ({
  page,
  context,
}) => {
  await page.goto(privateUrl)
  await login(page, 'product')
  const second = await context.newPage()
  await second.goto(privateUrl)
  const other = desk(second)
  await other.click('新建')
  await other.fill('title', '未发送的私有草稿')
  const session = privateUrl + '/api/session'
  const prior = await (await context.request.get(session)).json()
  await page.locator('.account').click()
  await desk(page).click('退出登录')
  await expect(second.locator('.access')).toBeVisible()
  await expect(second.locator('input[name=title]')).toHaveCount(0)
  await login(page, 'viewer')
  await expect(second.getByRole('navigation')).toBeVisible()
  await expect(other.button('新建')).toHaveCount(0)
  const current = await (await context.request.get(session)).json()
  expect(current.user.id).toBe('viewer')
  expect(current.sessionRevision).not.toBe(prior.sessionRevision)
  const headers = {
    'x-vibeone': 'web',
    'x-vibeone-session': prior.sessionRevision,
    origin: privateUrl,
    'idempotency-key': crypto.randomUUID(),
  }
  const stale = await context.request.post(project + '/commands', {
    data: { type: 'favorite.set', id: 'ONE-1', active: true },
    headers,
  })
  expect(stale.status()).toBe(401)
  expect((await stale.json()).code).toBe('session_changed')
  expect((await context.request.delete(session, { headers })).status()).toBe(401)
  expect((await (await context.request.get(session)).json()).user.id).toBe('viewer')
  await second.close()
})

test('an operator must re-confirm the exact runtime evidence before sharing it with the selected engine', async ({
  page,
  request,
}, testInfo) => {
  const { id, issue } = await completedTasks(request, 'ONE')
  const { click, dialog, submit } = desk(page)
  await issue({ type: 'review.submit', evidence: 'PR #55' })
  await issue({ type: 'review.decide', outcome: 'approve', reason: 'code' }, 'USER_REVIEWER')
  for (const criterion of [0, 1])
    await issue(
      { type: 'review.check', criterion, verdict: 'passed', evidence: 'Evidence ' + criterion },
      'USER_REVIEWER',
    )
  await issue({ type: 'review.decide', outcome: 'approve', reason: 'acceptance' }, 'USER_REVIEWER')
  await issue({
    type: 'release.plan',
    environment: 'stage',
    artifact: 'orders:v2',
    fallback: 'orders:v1',
    strategy: 'deploy canary',
  })
  async function worker(path: string, data: unknown) {
    const res = await request.post(privateUrl + '/api/runners/ONE/' + path, {
      data,
      headers: { authorization: 'Bearer ' + testKey('RUNNER_KEY') },
    })
    expect(res.ok(), await res.text()).toBe(true)
    return res.json()
  }
  const poll = () => worker('poll', { instance: 'e2e', engines: ['claude', 'codex'] })
  await poll()
  await page.goto(privateUrl + '/#/ONE/work/' + id + '/delivery')
  await login(page, 'operator')
  await page.locator('.crumb .outline').click()
  const share = dialog.getByLabel('附带运维摘要')
  await expect(share).not.toBeChecked()
  await expect(dialog.locator('.telemetry')).toContainText('未检查')
  await share.check()
  const incident = await request.post(project + '/commands', {
    data: {
      type: 'incident.report',
      requirement: id,
      title: 'Private alert',
      severity: 'critical',
      detail: 'sensitive text',
    },
    headers: {
      authorization: 'Bearer ' + testKey('USER_OPERATOR'),
      'Idempotency-Key': crypto.randomUUID(),
    },
  })
  expect(incident.ok()).toBe(true)
  await click('提交执行')
  await expect(dialog.getByRole('alert')).toContainText('运维摘要已更新')
  await click('刷新摘要')
  await expect(share).not.toBeChecked()
  await expect(dialog.locator('.telemetry')).toContainText('严重 1')
  await share.focus()
  await page.keyboard.press('Space')
  await expect(share).toBeChecked()
  await page.setViewportSize({ width: 320, height: 810 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await share.evaluate((el) => el.parentElement!.clientHeight)).toBeLessThan(32)
  await share.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('sre.png') })
  const axe = await new AxeBuilder({ page }).include('.telemetry').analyze()
  expect(axe.violations).toEqual([])
  await submit()
  const job = await poll()
  expect(job.role).toBe('sre')
  expect(job.prompt).toContain('"critical":1')
  expect(job.prompt).not.toContain('Private alert')
  await worker('finish', {
    id: job.id,
    lease: job.lease,
    steps: [],
    completion: { status: 'succeeded', result: { checkpoint, summary: '只读运维建议样本' } },
  })
  await page.reload()
  await expect(page.locator('.telemetry')).toContainText('本次已共享的运维摘要')
})

test('delegated submission explains who can approve and still allows a contributor to return it', async ({
  page,
  request,
}, testInfo) => {
  const { id, issue } = await completedTasks(request, 'ONE')
  await issue({ type: 'review.submit', evidence: 'PR #55' }, 'USER_DEVELOPER')
  const { click, dialog, fill, submit } = desk(page)
  await page.setViewportSize({ width: 350, height: 760 })
  await page.goto(privateUrl + '/#/ONE/work/' + id + '/design')
  await login(page, 'admin')
  await click('评审代码')
  const status = dialog.getByRole('status')
  await expect(status).toContainText('你完成了本轮任务')
  await expect(status).toContainText('reviewer')
  await expect(dialog.locator('option[value="approve"]')).toBeDisabled()
  await expect(dialog.getByRole('combobox')).toHaveValue('return')
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('review-warning.png') })
  await dialog.locator('[name=reopened]').first().check()
  await fill('reason', '请核对关联测试')
  await submit('确认退回')
  await expect(page).toHaveURL(new RegExp(id + '/tasks'))
})

test('active monitoring alerts show ownership and await recovery from their sender', async ({
  page,
  request,
}, testInfo) => {
  const title = '模拟网关告警 ' + crypto.randomUUID()
  async function deliver(status: string) {
    const res = await request.post(privateUrl + '/api/hooks/ONE/alerts', {
      headers: { authorization: 'Bearer ' + testKey('ALERT_KEY') },
      data: {
        version: '4',
        alerts: [
          {
            status,
            startsAt: '2026-12-01T04:12:00Z',
            fingerprint: title,
            labels: { alertname: title, vibeone_resource: 'probe', severity: 'critical' },
          },
        ],
      },
    })
    expect(res.ok(), await res.text()).toBe(true)
  }
  await deliver('firing')
  await page.goto(privateUrl + '/#/ONE/incidents')
  await login(page, 'operator')
  const row = page.locator('.incident').filter({ hasText: title })
  const { submit } = desk(page)
  await expect(row).toContainText('send_resolved')
  await expect(row.getByRole('button', { name: '解决' })).toHaveCount(0)
  await row.getByRole('button', { name: '认领' }).click()
  await submit('确认认领')
  await expect(row).toContainText('operator 认领')
  await page.setViewportSize({ width: 320, height: 775 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await row.scrollIntoViewIfNeeded()
  expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('monitoring-owner.png') })
  await deliver('resolved')
  await page.reload()
  await page.getByRole('button', { name: '已解决', exact: true }).click()
  await expect(row).toContainText('Alertmanager 解决')
  await expect(row).toContainText('operator 认领')
  await expect(row).not.toContainText('send_resolved')
  await expect(row.getByRole('button', { name: '解决' })).toHaveCount(0)
})

test('versioned UI walkthrough isolates trial data, catches overflow and gates design review', async ({
  page,
  request,
}, testInfo) => {
  let revision: { id: string; version: number } | undefined
  const headers = { authorization: 'Bearer ' + testKey('USER_ADMIN') }
  async function issue(data: object) {
    const r = await request.post(project + '/commands', {
      headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
      data: { ...revision, ...data },
    })
    expect(r.ok(), await r.text()).toBe(true)
    const { id, version } = await r.json()
    revision = { id, version }
    return revision
  }
  const { id } = await issue({
    type: 'requirement.create',
    items: [],
    value: { ...sampleBrief, title: '月度交易报表' },
  })
  await issue({ type: 'requirement.confirm' })
  await issue({ type: 'task.import', items: planTasks, owner: 'developer' })
  const { click, button, dialog, fill, choose, submit } = desk(page)
  const wire = page.locator('.wire-card')
  const measurements = dialog.locator('.wire-progress')
  const trial = 'TRIAL-DO-NOT-SEND'
  const posted: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST') posted.push(r.postData() ?? '')
  })
  await page.goto(privateUrl + '/#/ONE/work/' + id + '/design')
  await login(page, 'admin')
  await click('编写方案')
  await fill('solution', sampleDesign.solution)
  await fill('validation', '走查范围为月报下载')
  await fill('risks', sampleDesign.risks)
  await click('添加页面')
  await dialog.getByLabel('页面标题').fill('<img src=bad>报表信息')
  await dialog.getByLabel('主操作文案').fill('准备下载')
  await dialog.getByLabel('字段名称 1').fill('文件名')
  await dialog.getByLabel('示例值 1').fill('销售报表')
  await click('新增一页')
  await dialog.getByLabel('页面布局').selectOption('summary')
  await dialog.getByLabel('页面标题').fill('核对报表内容')
  await dialog.getByText('预览页面流程').click()
  await expect(dialog.locator('.wire-stage')).toContainText('<img src=bad>')
  await expect(dialog.locator('.wire-stage img')).toHaveCount(0)
  await dialog.getByLabel('试填 文件名').fill(trial)
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await submit('保存为 v1')
  await expect(wire).toContainText('待走查')
  expect(JSON.stringify(posted)).not.toContain(trial)
  await expect(button('提交方案')).toHaveCount(0)
  const style = await page.addStyleTag({
    content: '.wire-measure .wire-title {display:block;width:900px !important}',
  })
  await click('打开走查')
  await expect(dialog.getByRole('alert')).toContainText('横向溢出')
  await expect(button('记录通过')).toBeDisabled()
  await choose('verdict', 'changes')
  await fill('notes', '长标题可能溢出')
  await submit('记录需修改')
  await style.evaluate((el) => el.parentNode?.removeChild(el))
  await expect(wire).toContainText('需修改')
  await click('修订原型')
  await dialog.getByLabel('页面标题').fill('月报文件')
  await submit('保存为 v2')
  await expect(wire).toContainText('待走查')
  await click('验证原型')
  await expect(measurements).toContainText('16 / 16')
  await expect(button('记录通过')).toBeDisabled()
  await page.screenshot({ path: testInfo.outputPath('wire-desktop.png') })
  const scan = await new AxeBuilder({ page }).include('.wire-preview').analyze()
  expect(scan.violations).toEqual([])
  await click('手机')
  for (const width of [1440, 850, 480, 390, 320]) {
    await page.setViewportSize({ width, height: 833 })
    expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
    expect(
      await page.locator('.wire-stage').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    ).toBe(true)
  }
  await button('准备下载').focus()
  await page.keyboard.press('Enter')
  await expect(dialog.locator('.wire-stage')).toContainText('核对报表内容')
  await expect(dialog.locator('.wire-stage')).toBeFocused()
  await click('确认')
  await expect(button('记录通过')).toBeDisabled()
  await click('错误')
  await page.screenshot({ path: testInfo.outputPath('wire-mobile.png') })
  await click('重试')
  await expect(button('记录通过')).toBeEnabled()
  await fill('notes', '已核实双尺寸布局与重试路径')
  await submit('记录通过')
  await expect(wire).toContainText('走查通过')
  await click('提交方案')
  await submit('提交方案评审')
  await page.reload()
  await expect(wire).toContainText('已核实双尺寸布局与重试路径')
  await expect(button('打开走查')).toHaveCount(0)
  await click('预览原型')
  await expect(dialog.locator('.wire-stage')).toContainText('月报文件')
  await expect(measurements).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByLabel('选择方案版本').selectOption('1')
  await expect(wire).toContainText('长标题可能溢出')
  const body = await (await request.get(project + '/requirements/' + id, { headers })).text()
  expect(body).not.toContain(trial)
})

test('an independent reviewer can inspect QA suggestions, record retests and review the submission history', async ({
  page,
  request,
}, testInfo) => {
  const { id, issue } = await completedTasks(request, 'ONE')
  await issue({ type: 'review.submit', evidence: 'PR #51' })
  await issue(
    { type: 'review.decide', outcome: 'approve', reason: '代码评审通过' },
    'USER_REVIEWER',
  )
  const { check, button, click, fill, choose, submit, dialog, approve } = desk(page)
  const worker = async (path: string, data: unknown) => {
    const res = await request.post(privateUrl + '/api/runners/ONE/' + path, {
      data,
      headers: { authorization: 'Bearer ' + testKey('RUNNER_KEY') },
    })
    expect(res.ok(), await res.text()).toBe(true)
    return res.json()
  }
  const poll = () => worker('poll', { instance: 'e2e', engines: ['claude', 'codex'] })
  await poll()
  await issue({ type: 'run.queue', role: 'qa', engine: 'codex' }, 'USER_REVIEWER')
  const job: WorkOrder = await poll()
  expect(job.role).toBe('qa')
  const cases = [
    {
      title: '脱敏下载',
      criterion: 1,
      steps: ['查看手机号', '复核导出的 CSV'],
      expected: '无法直接读取号码',
    },
  ]
  await worker('finish', {
    id: job.id,
    lease: job.lease,
    steps: [],
    completion: { status: 'succeeded', result: { summary: '建议使用脱敏样例', checkpoint, cases } },
  })
  await page.goto(privateUrl + '/#/ONE/work/' + id + '/agents')
  await login(page, 'reviewer')
  await expect(page.locator('.qa-suggestions')).toContainText('脱敏下载')
  await click('逐条验收')
  const progress = page.locator('.qa-list [role=status]')
  await expect(progress).toContainText('0 / 2 已通过')
  await check(1, '可以下载与打开文件')
  await expect(progress).toContainText('1 / 2 已通过')
  await expect(page.locator('.qa-row').first()).toContainText('reviewer')
  await page.screenshot({ path: testInfo.outputPath('acceptance.png') })
  expect((await new AxeBuilder({ page }).include('.qa-list').analyze()).violations).toEqual([])
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 780 })
  await button('记录标准 2').focus()
  await page.keyboard.press('Enter')
  await dialog.locator('.qa-suggestions summary').click()
  await expect(dialog).toContainText('无法直接读取号码')
  expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('acceptance-mobile.png') })
  expect((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations).toEqual([])
  await choose('verdict', 'blocked')
  await fill('evidence', '   ')
  await dialog.locator('[type=submit]').click()
  await expect(dialog.getByRole('alert')).toContainText('请填写实测证据')
  await expect(dialog.locator('select')).toHaveValue('blocked')
  await fill('evidence', '尚无脱敏样例')
  await submit()
  await check(2, '下载样例仅展示尾号', 'passed', true)
  await expect(progress).toContainText('2 / 2 已通过')
  await approve('记录验收', '按标准复核完毕')
  await page.locator('.tabs').getByText('方案与评审').click()
  await page.getByText('验收明细', { exact: false }).click()
  await page.getByText('2 次记录', { exact: false }).click()
  await expect(page.getByText('尚无脱敏样例', { exact: true })).toBeVisible()
  await expect(page.getByText('下载样例仅展示尾号', { exact: true })).toBeVisible()
  await expect(button('复测标准 2')).toHaveCount(0)
  expect(await page.locator('.paper').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
    true,
  )
})

test('hand over an open task, keep the approved owner and find it from a different account', async ({
  page,
  request,
}, testInfo) => {
  const { id, issue } = await completedTasks(request, 'ONE')
  await issue({ type: 'review.submit', evidence: 'PR #77' })
  await issue(
    { type: 'review.decide', outcome: 'return', reason: '请复核文件大小', reopened: ['T-1'] },
    'USER_REVIEWER',
  )
  const { dialog, button, click, submit, fill } = desk(page)
  await page.goto(privateUrl + '/#/ONE/work/' + id + '/tasks')
  await login(page, 'admin')
  const handover = button('改派 T-1')
  await handover.focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('新负责人')).toHaveValue('developer')
  await expect(dialog.getByLabel('新负责人').locator('option')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(handover).toBeFocused()
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 740 })
  await handover.click()
  await dialog.locator('[type=submit]').click()
  await expect(dialog.getByLabel('交接说明')).toBeFocused()
  await fill('reason', '请处理剩余的分片逻辑')
  expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  expect((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations).toEqual([])
  await page.screenshot({ path: testInfo.outputPath('handover-mobile.png') })
  await submit('确认改派')
  await expect(page.locator('.task-detail').first()).toContainText('developer')
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.locator('.tabs').getByText('方案与评审').click()
  const plan = page.locator('details').filter({ hasText: '送审时的任务计划' })
  await plan.locator('summary').click()
  await expect(plan.locator('.person').first()).toContainText('admin')
  await page.locator('.tabs').getByText('动态').click()
  await expect(
    page.getByText('T-1 · admin → developer · 请处理剩余的分片逻辑', { exact: true }),
  ).toBeVisible()
  await page.locator('.account').click()
  await click('退出登录')
  await login(page, 'developer')
  await click('我负责')
  await page.getByRole('textbox', { name: '搜索标题或编号' }).fill(id)
  const row = page.locator('.item').filter({ hasText: id }).first()
  await expect(row).toContainText('任务 1 项 · 就绪 1 项')
  await row.click()
  await expect(page.locator('.task-detail').first()).toContainText('developer')
  await page
    .locator('.task-detail')
    .first()
    .getByRole('button', { name: '完成', exact: true })
    .click()
  await fill('evidence', '分片验证通过')
  await submit()
  await expect(button('改派 T-1')).toHaveCount(0)
  await expect(row).toHaveCount(0)
})

test('a signed GitLab issue appears once with its trusted project link and no signing configuration', async ({
  page,
  request,
}) => {
  const body = readFileSync('deploy/examples/gitlab.json', 'utf8')
  const id = crypto.randomUUID(),
    now = new Date()
  const sender = new Webhook('whsec_' + Buffer.alloc(32, 7).toString('base64'))
  const headers = {
    'content-type': 'application/json',
    'webhook-id': id,
    'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
    'webhook-signature': sender.sign(id, now, body),
  }
  for (const duplicate of [false, true]) {
    const response = await request.post(privateUrl + '/api/hooks/ONE/gitlab', {
      data: body,
      headers,
    })
    expect(response.ok()).toBe(true)
    expect((await response.json()).duplicate).toBe(duplicate)
  }
  await page.goto(privateUrl + '/#/ONE/integrations')
  await login(page, 'product')
  const row = page.locator('.integration .wide-row').filter({ hasText: 'GitLab Issues' })
  await expect(row).toContainText('项目 42')
  await expect(row).not.toContainText('GITLAB_KEY')
  await page.goto(privateUrl + '/#/ONE/inbox')
  const entry = page.locator('.intake').filter({ hasText: 'GitLab' })
  await expect(entry).toHaveCount(1)
  await expect(entry).toContainText('shop #17')
  await entry.locator('.message').click()
  await expect(page.getByRole('dialog').getByRole('link')).toHaveAttribute(
    'href',
    'https://gitlab.example/orders/team/shop/-/issues/17',
  )
  await page.keyboard.press('Escape')
  await expect(entry.locator('.message')).toBeFocused()
  await entry.getByRole('checkbox').focus()
  await page.keyboard.press('Space')
  await expect(entry.getByRole('checkbox')).toBeChecked()
})

test('a verified path locks targets and requires independent checks and approvals per environment', async ({
  page,
  request,
}, info) => {
  const { click, button, dialog, fill, choose, submit, approve } = desk(page)
  const { id, issue, version } = await completedTasks(request, 'CI')
  const report = await request.post(privateUrl + '/api/hooks/CI/builds', {
    data: buildEvent(id, version, 'route-' + id),
    headers: {
      authorization: 'Bearer ' + testKey(quality.key),
      'content-type': 'application/cloudevents+json',
    },
  })
  expect(report.ok(), await report.text()).toBe(true)
  await issue({ type: 'review.submit', evidence: 'PR 21', build: (await report.json()).id })
  const accept = { type: 'review.decide', outcome: 'approve', reason: 'Passed' }
  await issue(accept, 'USER_REVIEWER')
  for (const criterion of [0, 1])
    await issue(
      { type: 'review.check', criterion, verdict: 'passed', evidence: 'run 12' },
      'USER_REVIEWER',
    )
  await issue(accept, 'USER_REVIEWER')
  await page.goto(privateUrl + '/#/CI/work/' + id + '/delivery')
  await login(page, 'admin')
  const path = page.locator('.release-path')
  const current = path.locator('[aria-current=step]')
  await expect(current).toContainText('预发演练')
  const configured = page.locator('.subpage')
  const verify = async (target: string) => {
    await click('创建发布计划')
    const select = dialog.locator('[name=environment]')
    await expect(select).toBeDisabled()
    await expect(select).toHaveValue(target)
    await expect(dialog.locator('[name=artifact]')).toHaveValue(artifact)
    await expect(dialog.locator('[name=artifact]')).toHaveAttribute('readonly', '')
    await fill('fallback', 'orders:previous')
    await fill('strategy', '观察响应时间和流量')
    await submit()
    await expect(button('下发部署')).toHaveCount(0)
    await approve('审批发布', '制品和回退方案已核对')
    await click('下发部署')
    await submit()
    await click('记录回执')
    await choose('result', 'success')
    await fill('evidence', '部署演练已完成')
    await submit()
  }
  await verify('stage')
  await expect(button('确认交付')).toHaveCount(0)
  await expect(button('通过本环境')).toBeDisabled()
  await click('立即检查')
  await expect(button('通过本环境')).toBeEnabled()
  await click('通过本环境')
  await expect(dialog).toContainText('下一环境 · 最终演练')
  await dialog.locator('[type=submit]').click()
  await expect(dialog.locator('[name=evidence]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button('通过本环境')).toBeFocused()
  await click('通过本环境')
  await fill('evidence', '预发指标已验证')
  await submit('保存验证记录')
  await expect(current).toContainText('最终演练')
  await expect(path.locator('.verified')).toHaveCount(1)
  await expect(button('查看档案')).toHaveCount(0)
  await page.reload()
  await expect(configured).toContainText('预发指标已验证')
  await expect(configured.locator('.observation-proof')).toContainText('验证')
  await expect(button('立即检查')).toHaveCount(0)
  await expect(button('下发部署')).toHaveCount(0)
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    const scan = await new AxeBuilder({ page }).include('.release-path').analyze()
    expect(scan.violations).toEqual([])
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(path).toBeVisible()
      expect(await path.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      if (width === 320 || width === 1440) {
        await path.scrollIntoViewIfNeeded()
        await page.screenshot({
          path: info.outputPath('promotion-' + theme + '-' + width + '.png'),
        })
      }
    }
  }
  await verify('final')
  await expect(button('通过本环境')).toHaveCount(0)
  await expect(button('确认交付')).toBeDisabled()
  await click('立即检查')
  await click('确认交付')
  await fill('evidence', '最终环境健康')
  await submit('完成交付')
  await expect(path.locator('.verified')).toHaveCount(2)
  await click('查看档案')
  await expect(dialog).toContainText('2 次下发')
  await expect(dialog).toContainText('2 项检查')
  await page.keyboard.press('Escape')
  await configured.getByText('之前的发布记录', { exact: false }).click()
  await expect(configured.locator('details .observation-proof')).toContainText('HTTP 200')
})

test('project limits distinguish disconnected and restricted engines, read-only tasks and pending holds', async ({
  page,
  request,
}, info) => {
  const { button, dialog, click, choose, submit } = desk(page)
  const post = async (data: object) => {
    const res = await request.post(privateUrl + '/api/projects/RD/commands', {
      data,
      headers: {
        authorization: 'Bearer ' + testKey('USER_ADMIN'),
        'idempotency-key': crypto.randomUUID(),
      },
    })
    expect(res.ok(), await res.text()).toBe(true)
    return res.json()
  }
  const auth = await request.post(privateUrl + '/api/runners/RD/poll', {
    data: { instance: 'limited', engines: ['codex', 'claude'] },
    headers: { authorization: 'Bearer ' + testKey('RD_RUNNER') },
  })
  expect(auth.ok()).toBe(true)
  const { id, version } = await post({
    type: 'requirement.create',
    items: [],
    value: { ...sampleBrief, owner: 'admin' },
  })
  await post({ type: 'requirement.confirm', id, version })
  const work = privateUrl + '/#/RD/work/'
  await page.goto(work + id + '/agents')
  await login(page, 'admin')
  await expect(page.locator('.subpage')).toContainText('项目未开放')
  await button('发起 AI 协作').focus()
  await page.keyboard.press('Enter')
  const quota = dialog.locator('.run-capacity')
  await expect(quota).toContainText('剩余 2')
  await expect(quota).toContainText('每月上限 9')
  await expect(quota).toContainText('仅开放 Codex')
  await expect(dialog.locator('option[value=claude]')).toBeDisabled()
  await choose('mode', 'sequence')
  await expect(quota).toContainText('本次需要 3 次')
  await expect(button('开始 3 步协作')).toBeDisabled()
  await page.setViewportSize({ width: 320, height: 770 })
  await quota.scrollIntoViewIfNeeded()
  await expect(quota).toBeInViewport({ ratio: 0.9 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.screenshot({ path: info.outputPath('quota-mobile.png') })
  await page.keyboard.press('Escape')
  await expect(button('发起 AI 协作')).toBeFocused()
  await click('发起 AI 协作')
  await submit('提交执行')
  await expect(button('取消执行')).toBeVisible()
  await page.goto(privateUrl + '/#/RD/runs')
  await expect(page.locator('.capacity-facts').first()).toContainText('预留 1')
  await expect(page.locator('.capacity-facts').first()).toContainText('剩余 1')
  await expect(page.locator('.capacity-facts').last()).toContainText('剩余 8')
  for (const scheme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), scheme)
    expect((await new AxeBuilder({ page }).include('.run-capacity').analyze()).violations).toEqual(
      [],
    )
  }
  await page.goto(work + id + '/agents')
  await click('取消执行')
  await submit('确认取消')
  await page.goto(privateUrl + '/#/RD/runs')
  await expect(page.locator('.capacity-facts').first()).toContainText('剩余 2')
  const ready = await completedTasks(request, 'RD')
  await page.goto(work + ready.id + '/agents')
  await click('发起 AI 协作')
  await choose('role', 'backend')
  await expect(quota.getByRole('status')).toContainText('只读')
  await expect(button('提交执行')).toBeDisabled()
  await expect(dialog).not.toContainText('可修改需求专属检出')
  await choose('role', 'reviewer')
  await expect(button('提交执行')).toBeEnabled()
})

async function imageReady(request: APIRequestContext) {
  const { id, version, issue } = await completedTasks(request, 'IM')
  const post = (path: string, key: string, data?: object) =>
    request.post(privateUrl + '/api/' + path, {
      data,
      headers: {
        authorization: 'Bearer ' + testKey(key),
        ...(data ? { 'content-type': 'application/cloudevents+json' } : {}),
      },
    })
  const report = await post('hooks/IM/builds', 'IMAGE_CI', buildEvent(id, version, 'image-' + id))
  expect(report.ok(), await report.text()).toBe(true)
  await issue({ type: 'review.submit', evidence: 'Review digest', build: (await report.json()).id })
  const approve = { type: 'review.decide', outcome: 'approve', reason: 'Verified' }
  await issue(approve, 'USER_REVIEWER')
  for (const criterion of [0, 1])
    await issue(
      { type: 'review.check', criterion, verdict: 'passed', evidence: 'Verified' },
      'USER_REVIEWER',
    )
  await issue(approve, 'USER_REVIEWER')
  return { id, post }
}

test('Kubernetes image plans bind the reviewed digest and reject a stale or invalid fallback', async ({
  page,
  request,
}, info) => {
  const { dialog, button, click, fill, submit } = desk(page)
  const { id, post } = await imageReady(request)
  await page.goto(privateUrl + '/#/IM/work/' + id + '/delivery')
  await login(page, 'admin')
  await click('创建发布计划')
  await expect(button('使用已检查版本')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(button('创建发布计划')).toBeFocused()
  const probe = await post('projects/IM/probes/orders', 'USER_ADMIN')
  expect((await probe.json()).status).toBe('healthy')
  await page.reload()
  await click('创建发布计划')
  await dialog.locator('summary').focus()
  await page.keyboard.press('Space')
  await expect(
    dialog.getByText('registry.example/shop/orders@sha256:' + 'c'.repeat(64)),
  ).toBeVisible()
  await expect(dialog.getByText(/UID ·/)).toBeVisible()
  await fill('fallback', artifact)
  await expect(button('提交审批')).toBeDisabled()
  await expect(dialog.getByRole('status')).toContainText('不能与本次发布相同')
  await fill('fallback', 'latest')
  await expect(button('提交审批')).toBeDisabled()
  await click('使用已检查版本')
  await expect(dialog.getByLabel('回退镜像')).toHaveValue('sha256:' + 'a'.repeat(64))
  await fill('strategy', '滚动发布，异常时申请回滚。')
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.setViewportSize({ width: 1380, height: 955 })
    const scan = await new AxeBuilder({ page }).include('[role=dialog]').analyze()
    expect(scan.violations).toEqual([])
    for (const width of [1380, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 890 })
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      const field = dialog.locator('[name=strategy]')
      await expect(field).toBeFocused()
      await expect
        .poll(() =>
          field.evaluate((el) => {
            const control = el.getBoundingClientRect()
            const fields = el.closest('.form-fields')!.getBoundingClientRect()
            return control.top >= fields.top + 3 && control.bottom <= fields.bottom - 3
          }),
        )
        .toBe(true)
      if (width === (theme === 'light' ? 1380 : 320))
        await page.screenshot({ path: info.outputPath('image-' + theme + '.png') })
    }
  }
  await submit('提交审批')
  await page.reload()
  await click('审批发布')
  await expect(dialog).toContainText('pkg:oci/orders@sha256%3A' + 'a'.repeat(64))
  await expect(dialog).toContainText('shop / orders')
  await expect(dialog).toContainText('容器 · api')
  await expect(button('批准计划')).toHaveCount(0)
})

test('Jira and manually captured feedback can be merged across channel filters without disclosing settings', async ({
  page,
  request,
}, info) => {
  const payload = readFileSync('deploy/examples/jira.json', 'utf8')
  const headers = {
    'content-type': 'application/json',
    'x-hub-signature':
      'sha256=' + createHmac('sha256', testKey('JIRA_INTAKE_KEY')).update(payload).digest('hex'),
  }
  for (const duplicate of [false, true]) {
    const res = await request.post(privateUrl + '/api/hooks/ONE/jira', { data: payload, headers })
    expect(res.ok()).toBe(true)
    expect((await res.json()).duplicate).toBe(duplicate)
  }
  await page.goto(privateUrl + '/#/ONE/integrations')
  await login(page, 'product')
  const { dialog, button, click, fill, submit } = desk(page)
  const row = page.locator('.integration .wide-row').filter({ hasText: 'Jira Cloud' })
  await expect(row).toContainText('项目 SHOP')
  await expect(row).not.toContainText('JIRA_INTAKE_KEY')
  await page.goto(privateUrl + '/#/ONE/inbox')
  const source = page.getByRole('combobox', { name: '收件来源' })
  await source.selectOption('jira')
  await click('录入消息')
  await fill('text', '线下反馈补充核对时间')
  await submit()
  await expect(source).toHaveValue('')
  await source.selectOption('jira')
  const ticket = page.locator('.intake').filter({ hasText: 'SHOP-217' })
  await expect(page.locator('.intake')).toHaveCount(1)
  await expect(ticket).toContainText('叶筱')
  await ticket.locator('.message').click()
  await expect(dialog.getByRole('link')).toHaveAttribute(
    'href',
    'https://example.atlassian.net/browse/SHOP-217',
  )
  await page.keyboard.press('Escape')
  await expect(ticket.locator('.message')).toBeFocused()
  await ticket.getByRole('checkbox').focus()
  await page.keyboard.press('Space')
  await expect(ticket.getByRole('checkbox')).toBeChecked()
  await source.focus()
  for (const mode of ['light', 'dark'] as const) {
    await page.evaluate((m) => (document.documentElement.dataset.theme = m), mode)
    for (const width of [1360, 875, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 780 })
      const overflow = await page
        .locator('main,.toolbar,.selection,.filters,.intake,.content')
        .evaluateAll((nodes) =>
          nodes
            .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
            .map((n) => n.className),
        )
      expect(overflow, mode + ' ' + width).toEqual([])
      if (width === (mode === 'light' ? 1360 : 320))
        await page.screenshot({ path: info.outputPath('jira-' + mode + '.png') })
    }
    const a11y = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(a11y.violations.map((v) => v.id)).toEqual([])
  }
  await page.getByPlaceholder('搜索消息、发件人或来源').fill('__no_match__')
  await expect(page.getByText('没有匹配的收件。')).toBeVisible()
  await button('清除筛选').focus()
  await page.keyboard.press('Enter')
  await expect(source).toBeFocused()
  await source.selectOption('manual')
  const manual = page.locator('.intake').filter({ hasText: '线下反馈补充核对时间' })
  await manual.getByRole('checkbox').check()
  await click('已选 2 条')
  await expect(dialog).toContainText('SHOP-217')
  await expect(dialog).toContainText('线下反馈补充核对时间')
  await page.keyboard.press('Escape')
  await click('合并建单')
  await expect(dialog.locator('[name=description]')).toHaveValue(
    /提交人[\s\S]*线下反馈补充核对时间/,
  )
  await page.keyboard.press('Escape')
  await click('已忽略')
  await expect(page.locator('.selection')).toHaveCount(0)
  await click('待整理')
  await expect(manual.getByRole('checkbox')).not.toBeChecked()
})

test('a tree or merge mismatch blocks review until a fresh CI event matches the source', async ({
  request,
  page,
}, info) => {
  const { id, issue } = await completedTasks(request, 'GT')
  const edit = await issue({ type: 'task.move', taskId: 'T-1', status: 'todo' })
  const { button, click, submit, dialog, fill } = desk(page)
  const post = async (path: string, actor: string, value: unknown) => {
    const response = await request.post(privateUrl + '/api/' + path, {
      headers: {
        authorization: 'Bearer ' + testKey(actor),
        'Idempotency-Key': crypto.randomUUID(),
        'content-type': path.startsWith('hooks/')
          ? 'application/cloudevents+json'
          : 'application/json',
      },
      data: value,
    })
    expect(response.ok(), await response.text()).toBe(true)
    return await response.json()
  }
  const poll = () =>
    post('runners/GT/poll', 'TREE_RUNNER', { instance: 'tree-worker', engines: ['claude'] })
  expect(await poll()).toBeNull()
  await post('projects/GT/commands', 'USER_ADMIN', {
    ...edit,
    type: 'run.queue',
    engine: 'claude',
    role: 'backend',
    taskId: 'T-1',
  })
  const job: WorkOrder = await poll()
  await post('runners/GT/finish', 'TREE_RUNNER', {
    id: job.id,
    lease: job.lease,
    steps: [],
    completion: {
      status: 'succeeded',
      result: { summary: '测试检查点', checkpoint: { ...checkpoint, files: 3 } },
    },
  })
  await issue({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'checks' })
  const { version } = await issue({
    type: 'task.move',
    taskId: 'T-2',
    status: 'done',
    evidence: 'tests',
  })
  const report = async (tree: string | undefined, status: string, change?: number) => {
    const event = buildEvent(id, version, crypto.randomUUID())
    Object.assign(event.data.customData, { tree, change })
    const response = await post('hooks/GT/builds', 'TREE_CI', event)
    expect(response.status).toBe(status)
    await page.reload()
  }
  await page.goto(privateUrl + '/#/GT/work/' + id + '/tasks')
  await login(page, 'admin')
  const work = privateUrl + '/#/GT/work/' + id
  await page.goto(work + '/agents')
  const ticket = page.locator('.review-ticket')
  await ticket.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(ticket).toContainText('GitHub · #88')
  await page.setViewportSize({ width: 320, height: 780 })
  expect(await ticket.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy()
  const file = page.waitForEvent('download')
  await button('下载评审单').click()
  const downloaded = await file
  const payload = reviewTicket.parse(JSON.parse(readFileSync(await downloaded.path(), 'utf8')))
  expect(payload).toEqual({
    format: 1,
    requirement: id,
    checkpoint: { ...checkpoint, files: 3 },
    target: {
      provider: 'github',
      projectId: 88,
      projectUrl: 'https://github.com/Example/orders',
      branch: 'main',
    },
  })
  await downloaded.delete()
  await expect(ticket.getByRole('status')).toBeVisible()
  expect((await new AxeBuilder({ page }).include('.checkpoint').analyze()).violations).toEqual([])
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto(work + '/tasks')
  const section = page.locator('.subpage .tree-check')
  const summary = section.locator('summary')
  await expect(summary).toHaveText('等待 Git 树核对')
  await report(undefined, 'incomplete')
  await expect(summary).toHaveText('CI 未上报 Git 树')
  await expect(button('提交代码评审')).toBeDisabled()
  await report('e'.repeat(40), 'failed')
  await expect(summary).toHaveText('Git 树不一致')
  await expect(section.locator('..')).not.toContainText('修复失败项')
  await expect(button('提交代码评审')).toBeDisabled()
  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(section).toContainText(job.id)
  await expect(section).toContainText(checkpoint.tree)
  await expect(section).toContainText('e'.repeat(40))
  for (const mode of ['dark', 'light']) {
    await page.evaluate((m) => (document.documentElement.dataset.theme = m), mode)
    for (const width of [1280, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 936 })
      await section.scrollIntoViewIfNeeded()
      expect(await section.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
      if (width === (mode === 'dark' ? 320 : 1280))
        await page.screenshot({ path: info.outputPath('source-' + mode + '.png') })
    }
    const scan = await new AxeBuilder({ page }).include('.build-panel').analyze()
    expect(scan.violations.map((v) => v.id)).toEqual([])
  }
  const proof = page.locator('.subpage .merge-check')
  for (const [n, state, hint] of [
    [undefined, 'incomplete', '缺少合并编号'],
    [90, 'incomplete', '暂时无法核对'],
    [91, 'failed', '合并记录不符'],
  ] as const) {
    await report(checkpoint.tree, state, n)
    await expect(proof).toContainText(hint)
    await expect(proof.locator('a')).toHaveCount(0)
    await expect(button('提交代码评审')).toBeDisabled()
  }
  await report(checkpoint.tree, 'passed', 92)
  await proof.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(proof.locator('a')).toHaveAttribute(
    'href',
    'https://github.com/Example/orders/pull/92',
  )
  for (const [mode, width] of [
    ['dark', 320],
    ['light', 1280],
  ] as const) {
    await page.evaluate((m) => (document.documentElement.dataset.theme = m), mode)
    await page.setViewportSize({ width, height: 815 })
    expect(await proof.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
    await proof.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('merge-' + mode + '.png') })
    expect(
      (await new AxeBuilder({ page }).include('.build-panel').analyze()).violations.map(
        (v) => v.id,
      ),
    ).toEqual([])
  }
  await expect(summary).toHaveText('Git 树一致')
  await expect(button('提交代码评审')).toBeEnabled()
  await click('提交代码评审')
  await expect(dialog.locator('.tree-check summary')).toHaveText('Git 树一致')
  await expect(dialog.locator('.merge-check summary')).toContainText('合并记录一致 · GitHub #92')
  await fill('evidence', 'Verified branch and checkout')
  await submit('提交代码评审')
  await expect(page.locator('.build-panel')).toContainText('已冻结')
  await expect(page.locator('.tree-check summary')).toHaveText('Git 树一致')
})

test('runtime approval verifies the live route, handles errors and preserves reviewed weights across reloads', async ({
  page,
  request,
}, info) => {
  const { id } = await imageReady(request)
  const { dialog, button, click, fill, submit, choose } = desk(page)
  await page.goto(privateUrl + '/#/IM/work/' + id + '/delivery')
  await login(page, 'admin')
  await click('创建发布计划')
  await choose('environment', 'edge')
  await expect(button('提交审批')).toBeDisabled()
  await expect(dialog.getByLabel('部署目标')).toContainText('Traefik · orders')
  const path = '**/projects/IM/probes/traffic/preview'
  let finish!: () => void
  const response = new Promise<void>((resolve) => {
    finish = resolve
  })
  let requests = 0
  const unavailable = async (route: import('@playwright/test').Route) => {
    requests++
    await response
    await route.fulfill({
      json: {
        status: 'unknown',
        summary: '网关核验超时。请核查上游能否在 2.5 秒内响应，以及代理等待时长，再重试。',
      },
    })
  }
  await page.route(path, unavailable)
  const verify = dialog.locator('.runtime-preview button')
  await verify.focus()
  await page.keyboard.press('Enter')
  await expect(verify).toBeDisabled()
  await expect(verify).toBeFocused()
  await expect(dialog.getByRole('status')).toContainText(
    '核对线上标记和各路径上游，接收器请求限时 27 秒。',
  )
  await page.keyboard.press('Space')
  await expect(button('提交审批')).toBeDisabled()
  await page.setViewportSize({ width: 320, height: 812 })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await expect.poll(() => requests).toBe(1)
  await dialog
    .locator('.runtime-target')
    .screenshot({ path: info.outputPath('gateway-wait-320.png') })
  finish()
  await expect(dialog.getByRole('status')).toContainText('网关核验超时')
  await expect(verify).toBeFocused()
  await expect(verify).toBeEnabled()
  await expect(button('提交审批')).toBeDisabled()
  await dialog
    .locator('.runtime-target')
    .screenshot({ path: info.outputPath('gateway-timeout-320.png') })
  expect(
    await dialog.locator('.form-fields').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true)
  expect((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations).toEqual([])
  expect(requests).toBe(1)
  await page.unroute(path, unavailable)
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
  await page.route(
    path,
    (route) => route.fulfill({ status: 409, json: { message: '线上版本变化，请重新核验' } }),
    { times: 1 },
  )
  await click('核验变更')
  await expect(dialog.getByRole('status')).toContainText('线上版本变化')
  await expect(button('提交审批')).toBeDisabled()
  await button('核验变更').focus()
  await page.keyboard.press('Enter')
  await expect(button('重新核验')).toBeEnabled()
  await expect(dialog.locator('.runtime-version').last()).toContainText('green 20%')
  await choose('environment', 'live')
  await expect(dialog.getByLabel('回退镜像')).toBeVisible()
  await choose('environment', 'edge')
  await expect(button('提交审批')).toBeDisabled()
  await click('核验变更')
  await expect(button('重新核验')).toBeEnabled()
  await fill('strategy', '观察错误率，一旦超过阈值申请回滚。')
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.setViewportSize({ width: 1380, height: 922 })
    expect((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations).toEqual(
      [],
    )
    for (const width of [1380, 390, 320]) {
      await page.setViewportSize({ width, height: 860 })
      await dialog.getByLabel('部署目标').scrollIntoViewIfNeeded()
      await expect(dialog.locator('.runtime-target')).toBeInViewport({ ratio: 0.9 })
      expect(
        await dialog.locator('.form-fields').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      ).toBe(true)
      if (width === (theme === 'light' ? 1380 : 320))
        await page.screenshot({ path: info.outputPath('runtime-' + theme + '.png') })
    }
  }
  await submit('提交审批')
  await page.reload()
  await click('审批发布')
  await expect(dialog.getByLabel('部署目标')).toContainText('shop.example /api/ · 移除前缀')
  await expect(dialog.locator('.runtime-version').first()).toContainText('blue 100%')
  await expect(dialog.locator('.runtime-version').last()).toContainText('green 20%')
  await expect(button('批准计划')).toHaveCount(0)
  await expect(dialog).not.toContainText('EDGE_READ')
  await page.keyboard.press('Escape')
  const additional = await imageReady(request)
  await page.goto(privateUrl + '/#/IM/work/' + additional.id + '/delivery')
  await click('创建发布计划')
  await choose('environment', 'routes')
  await click('核验变更')
  const comparison = dialog.getByRole('region', { name: '路由变更对比' })
  await expect(comparison).toContainText('1 / 3 条路径有变化')
  await expect(dialog.getByRole('status')).toContainText('已核对 3 条路径。回退版本已核验')
  await expect(comparison.locator('.gt-change').first()).toContainText('/orders/')
  await expect(comparison.locator('.gt-change').first()).toContainText('移除前缀')
  await expect(comparison.locator('.gt-change').last()).toContainText('保留前缀')
  await expect(comparison.locator('.gt-change').first()).toContainText('green 25%')
  await expect(comparison.locator('.gt-change').last()).toContainText('保持')
  for (const [theme, width] of [
    ['dark', 320],
    ['light', 1380],
  ] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.setViewportSize({ width, height: 890 })
    await comparison.scrollIntoViewIfNeeded()
    expect(
      await dialog.locator('.form-fields').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    ).toBe(true)
    expect(
      (await new AxeBuilder({ page }).include('.runtime-target').analyze()).violations,
    ).toEqual([])
    await page.screenshot({ path: info.outputPath('gateway-release-' + theme + '.png') })
  }
  await fill('strategy', '订单灰度，后台保持原有流量。')
  await submit('提交审批')
  await page.reload()
  await click('审批发布')
  await expect(comparison).toContainText('1 / 3 条路径有变化')
  await expect(comparison).toContainText('internal 100%')
  await expect(comparison.locator('.gt-change').first()).toContainText('移除前缀')
  await expect(comparison).toContainText('green 25%')
  await expect(button('批准计划')).toHaveCount(0)
  await expect(dialog).not.toContainText('PATHS_READ')
  await page.keyboard.press('Escape')
  const result = await request.get(privateUrl + '/api/projects/IM/requirements/' + additional.id, {
    headers: { authorization: 'Bearer ' + testKey('USER_ADMIN') },
  })
  const release = (await result.json()).item.releases.at(-1)
  const baseline = release.change.current
  expect(baseline.stripPrefixes).toEqual(['/orders/'])
  const source = {
    format: 'io.vibeone.traffic.v1',
    project: 'IM',
    environment: 'routes',
    target: release.runtime,
    digest: baseline.digest,
    paths: baseline.routes.map((row: { prefix: string; traffic: { pool: string }[] }) => ({
      ...row,
      pools: row.traffic.map((r) => r.pool),
      ...(baseline.stripPrefixes.includes(row.prefix) ? { stripPrefix: true } : {}),
    })),
  }
  await page.goto(privateUrl + '/#/IM/connections')
  await page.getByRole('button', { name: /^发布与网关/ }).click()
  await click('调整分流')
  const load = (data: object) =>
    dialog.getByLabel('选择模板文件').setInputFiles({
      name: 'store.traffic.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
  await load({
    ...source,
    paths: source.paths.map((row: { prefix: string; pools: string[]; traffic: unknown }) => ({
      prefix: row.prefix,
      pools: row.pools,
      traffic: row.traffic,
    })),
  })
  await expect(dialog.getByRole('alert')).toContainText('转发方式与近期检查不符')
  await expect(button('比较变更')).toBeDisabled()
  await click('更换模板')
  await load({ ...source, digest: 'sha256:' + 'b'.repeat(64) })
  await expect(dialog.getByRole('alert')).toContainText('参照版本与近期检查不符')
  await expect(button('比较变更')).toBeDisabled()
  expect((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations).toEqual([])
  await click('更换模板')
  await load({ ...source, target: { ...source.target, name: 'old' } })
  await expect(dialog.getByRole('alert')).toContainText('目标或策略已变化')
  await expect(button('比较变更')).toBeDisabled()
  await click('更换模板')
  await load(source)
  await expect(dialog).toContainText('目标和参照分流与近期检查一致')
  await expect(button('比较变更')).toBeEnabled()
})
