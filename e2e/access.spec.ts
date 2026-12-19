import { test, expect, type Page } from '@playwright/test'
import { testKey, sampleBrief } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import type { WorkOrder } from '../packages/contracts/model.ts'

const project = privateUrl + '/api/projects/ONE'
async function login(page: Page, id: string) {
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await desk(page).click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_' + id.toUpperCase()))
  await desk(page).click('登录')
  await expect(page.getByRole('navigation')).toBeVisible()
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
}) => {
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
  }
  await worker('finish', {
    id: job.id,
    lease: job.lease,
    steps: [{ tag: 'message', text: '模拟执行回传' }],
    completion: {
      status: 'succeeded',
      result: {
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
  await click('核对需求草稿')
  await expect(dialog.locator('[name=title]')).toHaveValue(brief.title)
  await submit('保存修改')
  await expect(page.locator('h1')).toHaveText(brief.title)
  await expect(page.locator('.subpage')).toContainText('此次建议仅供回查')
  await expect(button('核对需求草稿')).toHaveCount(0)
  await page.locator('.crumb .outline').click()
  await choose('engine', 'codex')
  await submit()
  await click('取消执行')
  await submit('确认取消')
  await expect(page.locator('.subpage')).toContainText('已取消')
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
        : { design: role === 'designer' ? design : { ...design, solution: '服务端设计' } }
    await post('/api/runners/ONE/finish', {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: { status: 'succeeded', result: { summary: role, ...result } },
    })
  }
  await page.reload()
  await click('核对方案和任务')
  await expect(dialog.locator('[name=solution]')).toHaveValue('交互原型\n\n服务端设计')
  await expect(dialog.locator('[name=validation]')).toHaveValue('')
  await dialog.getByRole('button', { name: '保存方案与任务' }).click()
  await expect(dialog.locator('[name=validation]')).toBeFocused()
  await fill('validation', '人工复查交互与接口')
  await submit()
  await expect(page.locator('.subpage')).toContainText('人工复查交互与接口')
  await expect(page.locator('.meta')).toContainText('方案设计')
  await click('查看当前任务')
  await expect(page.locator('.task-detail')).toHaveCount(2)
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
