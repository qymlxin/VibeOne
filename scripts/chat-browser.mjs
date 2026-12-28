import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { stage } from '../apps/web/chat/stage.mjs'

const button = (parent, name) => parent.getByRole('button', { name, exact: true })
async function login(page, origin, key) {
  await page.goto(origin)
  await page.locator('input[name=key]').fill(key)
  await button(page, '连接').click()
  await page.locator('header').waitFor()
  assert.ok(
    !(await page.evaluate(
      (k) => [localStorage, sessionStorage].some((storage) => JSON.stringify(storage).includes(k)),
      key,
    )),
  )
}
async function verifyApps(p, { tmp, kind, web }) {
  const click = (name) => button(p, name).click()
  const input = p.locator('.box textarea')
  await click('项目插件')
  await click('信任并启用 执行提醒')
  await button(p, '停用 执行提醒').waitFor()
  await p.keyboard.press('Escape')
  await click('插件命令')
  await click('切换本页提醒')
  await click('插件命令')
  await expect(p.getByRole('dialog')).toContainText(/等待执行开始|正在观察执行状态/)
  await p.keyboard.press('Escape')
  await click('项目插件')
  await click('停用 执行提醒')
  await button(p, '信任并启用 执行提醒').waitFor()
  await click('信任并启用 协作提纲')
  await click('信任并启用 交接片段')
  await button(p, '停用 交接片段').waitFor()
  await click('信任并启用 本地引用')
  await button(p, '停用 本地引用').waitFor()
  await p.keyboard.press('Escape')
  await click('插件命令')
  const files = p.getByLabel('选择文件', { exact: true })
  await files.setInputFiles([
    { name: 'draft.md', mimeType: 'text/plain', buffer: Buffer.from('first line\nkeep second') },
    { name: '.env', mimeType: 'text/plain', buffer: Buffer.from('never') },
  ])
  await expect(button(p, '预览 .env')).toHaveCount(0)
  await click('预览 draft.md')
  const preview = p.getByLabel('引用预览')
  await expect(preview).toHaveValue('first line\nkeep second')
  await preview.fill('keep second')
  await click('插入引用')
  await expect(input).toHaveValue('keep second')
  await input.fill('')
  await click('插件命令')
  await expect(preview).toHaveCount(0)
  await p.keyboard.press('Escape')
  await click('项目插件')
  await click('停用 本地引用')
  await button(p, '信任并启用 本地引用').waitFor()
  await p.keyboard.press('Escape')
  await click('插件命令')
  await click('插入协作提纲')
  await expect(input).toHaveValue(/请先给出协作计划/)
  await input.fill('')
  await button(p, '处理选段').first().click()
  const excerpt = p.getByLabel('核对选段')
  const submit = button(p, '导出交接文件')
  const crop = button(p, '只保留选中部分')
  await excerpt.fill('请移除\u202E字符')
  await expect(submit).toBeDisabled()
  await click('清空选段')
  await expect(excerpt).toBeFocused()
  await expect(submit).toBeDisabled()
  await excerpt.fill('长'.repeat(24001))
  await submit.click()
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('24,000')
  await excerpt.fill('不交付的前文\n经审核的短片段\n不交付的后文')
  // Native Home and End have different meanings on macOS and Linux.
  await excerpt.evaluate((field) =>
    field.setSelectionRange(field.value.indexOf('\n') + 1, field.value.lastIndexOf('\n')),
  )
  await expect(crop).toBeEnabled()
  await crop.press('Enter')
  await expect(excerpt).toHaveValue('经审核的短片段')
  await expect(excerpt).toBeFocused()
  await expect(crop).toBeDisabled()
  await click('导出交接文件')
  const download = p.waitForEvent('download')
  await click('浏览器下载 JSON')
  const file = join(tmp, 'excerpt-' + kind + '.json')
  await (await download).saveAs(file)
  const event = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(event, {
    specversion: '1.0',
    id: event.id,
    type: 'io.vibeone.chat.excerpt.v1',
    source: 'urn:vibeone:chat:VO',
    datacontenttype: 'application/json',
    data: { text: '经审核的短片段' },
  })
  await p.keyboard.press('Escape')
  await click('项目插件')
  const candidate = join(tmp, 'brief-' + kind)
  cpSync('examples/chat-plugins/brief', candidate, { recursive: true })
  const entry = join(candidate, 'app.mjs')
  const original = readFileSync(entry, 'utf8')
  const meta = JSON.parse(readFileSync(join(candidate, 'plugin.json'), 'utf8'))
  writeFileSync(join(candidate, 'plugin.json'), JSON.stringify({ ...meta, version: '1.0.1' }))
  writeFileSync(
    entry,
    "export default {apiVersion:'0.1', activate(ctx){ctx.scope.add(()=>document.body.dataset.cleaned='yes'); throw Error('test')}}",
  )
  const publish = () =>
    stage([candidate, 'examples/chat-plugins/excerpt', 'examples/chat-plugins/notify'], 'VO', web)
  await publish()
  await click('刷新目录')
  await click('信任并更新 协作提纲')
  await expect(p.getByRole('alert')).toContainText('仍可使用')
  await expect(p.locator('body')).toHaveAttribute('data-cleaned', 'yes')
  await p.keyboard.press('Escape')
  await click('插件命令')
  await click('插入协作提纲')
  await expect(input).toHaveValue(/验收和回滚/)
  await input.fill('')
  writeFileSync(entry, original.replace('请先给出协作计划', '第二版模板'))
  await publish()
  await click('项目插件')
  await click('刷新目录')
  await click('信任并更新 协作提纲')
  await expect(button(p, '信任并更新 协作提纲')).toHaveCount(0)
  await p.keyboard.press('Escape')
  await click('插件命令')
  await click('插入协作提纲')
  await expect(input).toHaveValue(/第二版模板/)
  await click('项目插件')
  await click('停用 协作提纲')
  await click('停用 交接片段')
  await p.keyboard.press('Escape')
  await expect(button(p, '插件命令')).toHaveCount(0)
  await expect(button(p, '处理选段')).toHaveCount(0)
  await expect(input).toHaveValue(/第二版模板/)
  await input.fill('')
}
async function verifyRoster(p, { command, space, poll, call, node, group }) {
  const click = (name) => button(p, name).click()
  const sheet = p.getByRole('dialog')
  const editor = p.getByLabel('消息', { exact: true })
  const select = sheet.getByRole('combobox', { name: '默认接收者' })
  const architect = sheet.getByRole('checkbox', { name: /架构师/ })
  const steward = sheet.getByRole('checkbox', { name: /管家/ })
  const save = button(sheet, '保存成员')
  const manage = async () => {
    await click('管理对话')
    await click('调整会话成员')
    await expect(save).toBeDisabled()
  }
  const fits = async () => {
    assert.ok(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  const finish = (job) =>
    call(
      'nodes/VO/finish',
      {
        id: job.id,
        lease: job.lease,
        status: 'succeeded',
        answer: '已完成测试',
        steps: [],
      },
      node,
    )
  // A prior author cannot be removed, even when that turn is outside the latest page.
  await manage()
  await architect.uncheck()
  await save.click()
  await expect(sheet.getByRole('alert')).toContainText('历史记录')
  await expect(architect).not.toBeChecked()
  await p.keyboard.press('Escape')

  const title = '队列复核'
  await click('新建对话')
  await sheet.getByLabel('对话名称').fill(title)
  await button(sheet, '创建对话').click()
  await expect(p.locator('header .caption')).toHaveText(title)
  const { id } = (await space()).sessions.find((s) => s.title === title)
  const history = () => call('projects/VO/sessions/' + id)
  await p.setViewportSize({ width: 570, height: 720 })
  await editor.fill('默认接收者草稿')
  await manage()
  await steward.uncheck()
  await expect(save).toBeDisabled()
  await expect(select).toBeDisabled()
  await steward.check()
  await architect.check()
  await select.selectOption({ label: '架构师' })
  await fits()
  // Make the other client win *after* the local review, before the Host commits.
  await p.route(
    '**/commands',
    async (route) => {
      await command({
        type: 'session.members',
        id,
        previous: ['steward'],
        agentIds: group.agentIds,
      })
      await route.continue()
    },
    { times: 1 },
  )
  await save.click()
  await expect(sheet.getByRole('alert')).toContainText('调整未生效')
  await expect(select).toHaveValue(group.agentIds[1])
  await click('已核对，保留我的选择')
  await save.click()
  await expect(sheet).toHaveCount(0)
  await expect(editor).toHaveValue('默认接收者草稿')
  await button(p, '选择成员，当前 架构师').waitFor()
  await click('发送')
  await expect(editor).toHaveValue('')
  const first = await poll()
  assert.equal(first.engine, 'claude')
  assert.equal(first.text, '默认接收者草稿')
  await finish(first)
  await p.locator('article').getByText('已完成测试').waitFor()

  // An explicit mention of even the old default must survive a default change.
  await editor.fill('@架构师')
  await editor.press('Enter')
  await editor.fill('指定成员的草稿')
  await p.emulateMedia({ colorScheme: 'dark' })
  await p.setViewportSize({ width: 320, height: 690 })
  await manage()
  await select.selectOption({ label: '管家' })
  await fits()
  await save.click()
  await expect(sheet).toHaveCount(0)
  await expect(editor).toHaveValue('指定成员的草稿')
  await button(p, '选择成员，当前 架构师').waitFor()
  await editor.fill('@管家')
  await editor.press('Enter')
  await editor.fill('保留草稿，不得改投')
  await manage()
  await steward.uncheck()
  await save.click()
  await expect(sheet).toHaveCount(0)
  await expect(editor).toHaveValue('保留草稿，不得改投')
  await expect(button(p, '发送')).toBeDisabled()
  await click('重新选择成员')
  await p.getByRole('option', { name: /架构师/ }).click()
  await click('发送')
  await expect(editor).toHaveValue('')
  const running = await poll()
  assert.equal(running.text, '保留草稿，不得改投')
  await click('管理对话')
  await click('暂停队列')
  await expect(sheet).toHaveCount(0)
  await editor.fill('排队一')
  await click('发送')
  await expect(editor).toHaveValue('')
  await click('管理对话')
  await expect(button(sheet, '调整会话成员')).toBeDisabled()
  await click('取消全部排队消息')
  await expect(sheet).toContainText('「队列复核」中等待执行的 1 条消息')
  await fits()
  await click('返回')
  assert.equal((await history()).session.queued, 1)
  await click('取消全部排队消息')
  await p.route(
    '**/commands',
    async (route) => {
      await command({ type: 'turn.send', id, text: '排队二' })
      await route.continue()
    },
    { times: 1 },
  )
  await click('确认取消排队')
  await expect(sheet.getByRole('alert')).toContainText('队列已变化')
  await expect(button(sheet, '确认取消排队')).toBeDisabled()
  assert.equal((await history()).session.queued, 2)
  await click('返回')
  await click('取消全部排队消息')
  await expect(sheet).toContainText('等待执行的 2 条消息')
  await click('确认取消排队')
  await expect(sheet).toHaveCount(0)
  await expect(button(p, '取消排队')).toHaveCount(0)
  const cleared = await history()
  assert.deepEqual(
    cleared.turns.map((t) => t.status),
    ['succeeded', 'running', 'cancelled', 'cancelled'],
  )
  assert.ok(cleared.session.paused && cleared.session.active)
  assert.equal(cleared.session.queued, 0)
  await finish(running)
}
export async function verifyBrowser(env) {
  const { origin, peer, admin, viewer, node } = env
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  const errors = []
  const create = async (width, height, colorScheme) => {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme })
    page.setDefaultTimeout(9000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text()))
        errors.push(m.text().slice(0, 180))
    })
    return page
  }
  const call = async (path, body, key = admin) => {
    const result = await fetch(peer + '/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: body && JSON.stringify(body),
    })
    assert.equal(result.status, 200, path)
    return result.json()
  }
  const command = (payload) => call('projects/VO/commands', payload)
  const space = () => call('projects/VO/space')
  const poll = () => call('nodes/VO/poll', { instance: 'lab', engines: ['codex', 'claude'] }, node)
  try {
    if (env.kind === 'local')
      await (await import('./chat-personal.mjs')).verifyPersonal(browser, env.web)
    const p = await create(1350, 860, 'light')
    const click = (name) => button(p, name).click()
    const modal = p.getByRole('dialog')
    const input = p.locator('.box textarea')
    await login(p, origin, admin)
    await p.locator('nav').getByRole('button', { name: /^设置/ }).click()
    const avatar = p.locator('.avatar-palette input').nth(1)
    await avatar.check()
    await expect(avatar).toBeChecked()
    await p.keyboard.press('Escape')
    await p.locator('nav').getByRole('button', { name: /^设置/ }).click()
    await expect(avatar).toBeChecked()
    await click('重置当前成员头像')
    await expect(avatar).not.toBeChecked()
    await p.keyboard.press('Escape')
    await button(p, '创建成员').first().click()
    await button(modal, '架构师').click()
    await modal.locator('select').selectOption('claude')
    await button(modal, '创建成员').click()
    await expect(modal).toHaveCount(0)
    await button(p.locator('nav'), '架构师').waitFor()
    await button(p, '新建对话').first().click()
    await modal.locator('input:not([type=checkbox])').fill('跨端会话设计')
    await modal.getByText('架构师', { exact: true }).click()
    await click('创建会话组')
    await input.waitFor()
    const group = (await space()).sessions.find((s) => s.title === '跨端会话设计')
    assert.equal(group.agentIds.length, 2)
    await input.fill('@未匹配')
    await input.press('Enter')
    await expect(input).toHaveValue('@未匹配')
    await input.fill('/plan')
    await input.press('Tab')
    await expect(input).toHaveValue(/目标与约束/)
    await input.fill('@架构')
    await input.press('Enter')
    await button(p, '选择成员，当前 架构师').waitFor()
    await input.fill('输入法编辑')
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await expect(input).toHaveValue('输入法编辑')
    // Select the whole draft on the very first frame containing the attachment.
    // A late caret reset must not turn a replacement into an accidental append.
    const attached = '输入法编辑\n附件「notes.md」\n本地引用\n'
    await input.evaluate((el, text) => {
      const select = () => {
        if (el.value === text) el.select()
        else if (el.isConnected) requestAnimationFrame(select)
      }
      requestAnimationFrame(select)
    }, attached)
    await p
      .locator('.box input[type=file]')
      .setInputFiles({ name: 'notes.md', mimeType: 'text/plain', buffer: Buffer.from('本地引用') })
    await expect(input).toHaveValue(attached)
    const selection = await input.evaluate(
      (el) =>
        new Promise((resolve) =>
          requestAnimationFrame(() => resolve([el.selectionStart, el.selectionEnd])),
        ),
    )
    assert.deepEqual(selection, [0, attached.length])
    await input.fill('接续测试')
    await expect(input).toHaveValue('接续测试')
    let drop = true
    await p.route('**/commands', async (route) => {
      if (!drop) return route.continue()
      drop = false
      await route.fetch()
      await route.abort()
    })
    await input.press('Enter')
    await expect(p.getByRole('alert')).toContainText('回执')
    await expect(input).toHaveValue('接续测试')
    await click('发送')
    await expect(input).toHaveValue('')
    await button(p, '取消排队').waitFor()
    assert.equal((await space()).sessions.find((s) => s.id === group.id).turnCount, 1)
    await verifyApps(p, env)
    await p.close()
    const job = await poll()
    assert.equal(job.engine, 'claude')
    assert.equal(job.text, '接续测试')
    const claim = { id: job.id, lease: job.lease }
    await call(
      'nodes/VO/heartbeat',
      { ...claim, answer: '正在生成', steps: [{ kind: 'plan', text: '验证窗口关闭' }] },
      node,
    )
    const phone = await create(360, 740, 'dark')
    await login(phone, peer, viewer)
    await phone.getByText('正在生成', { exact: true }).waitFor()
    await expect(phone.locator('.box')).toHaveCount(0)
    await button(phone, '管理对话').click()
    await expect(button(phone, '调整会话成员')).toHaveCount(0)
    await expect(button(phone, '取消全部排队消息')).toHaveCount(0)
    await phone.keyboard.press('Escape')
    await call(
      'nodes/VO/finish',
      {
        ...claim,
        status: 'succeeded',
        answer:
          '**已接续**\n\n~~~ts\n' +
          'LongCode'.repeat(50) +
          '\n~~~\n![blocked](https://example.invalid/a.png)',
        steps: [],
        usage: { input: 10, output: 12 },
        context: randomUUID(),
      },
      node,
    )
    await phone.locator('strong').filter({ hasText: '已接续' }).waitFor()
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 360)
    await button(phone, '打开导航').click()
    await expect(button(phone, '新建对话')).toHaveCount(0)
    await phone.keyboard.press('Escape')
    await button(phone, '对话详情').click()
    await phone.locator('.conversation-id summary').click()
    await expect(phone.locator('.conversation-id code')).toHaveText(group.id)
    await phone.keyboard.press('Escape')
    await button(phone, '打开导航').click()
    await button(phone, '项目插件').click()
    await button(phone, '信任并启用 执行提醒').click()
    await button(phone, '打开提醒设置').click()
    await expect(button(phone, '插入协作提纲')).toHaveCount(0)
    await button(phone, '切换本页提醒').click()
    await phone.close()
    for (let i = 0; i < 41; i++) {
      const { id } = await command({
        type: 'turn.send',
        id: group.id,
        agentId: 'steward',
        text: '分页验证 ' + i,
      })
      await command({ type: 'turn.cancel', id })
    }
    const again = await create(1200, 820, 'light')
    await login(again, origin, admin)
    await button(again, '加载更早记录').click()
    await again.locator('article').first().getByText('接续测试', { exact: true }).waitFor()
    await expect(again.locator('article')).toHaveCount(42)
    await again.keyboard.press('Control+k')
    await again.getByLabel('搜索内容').fill('接续测试')
    await again.getByRole('dialog').getByText('接续测试', { exact: true }).click()
    await expect(again.locator('#turn-1')).toBeFocused()
    const editor = again.locator('.box textarea')
    await editor.fill('原有草稿')
    await button(again, '转交成员').click()
    await button(again, '添加到草稿').click()
    await expect(editor).toHaveValue(/原有草稿[\s\S]*来自架构师的回复/)
    await button(again, '选择成员，当前 管家').waitFor()
    assert.equal((await space()).sessions.find((s) => s.id === group.id).turnCount, 42)
    await editor.fill('')
    await button(again, '管理对话').click()
    await button(again, '归档对话').click()
    await again.getByText('在 VibeOne 开始对话').waitFor()
    await button(again, '已归档对话').click()
    await again.getByLabel('搜索内容').fill('跨端会话设计')
    await button(again, '恢复对话').click()
    await again.locator('.box textarea').waitFor()
    assert.equal((await space()).sessions.find((s) => s.id === group.id).archived, false)
    await verifyRoster(again, { command, space, poll, call, node, group })
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
