import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const desktop = { width: 1140, height: 820 }
const mobile = { width: 320, height: 640 }

async function exercise({ origin, owner, dir }) {
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const page = await browser.newPage({ viewport: desktop, colorScheme: 'light' })
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', () => errors.push('page error'))
    const click = (name) => button(page, name).click()
    const switcher = (name) => button(page, '切换项目，当前 ' + name)
    const edit = page.getByLabel('项目名称', { exact: true })
    const composer = page.locator('.box textarea')
    const modal = page.getByRole('dialog', { name: '管理个人项目' })
    const manage = async (name) => {
      await switcher(name).click()
      await click('管理个人项目')
      await expect(button(page, '创建项目')).toBeEnabled()
    }
    const fits = async () => {
      assert.ok(
        await modal.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth,
        ),
        'Personal projects must fit the sheet',
      )
    }
    const request = async (path, data) => {
      const response = await fetch(origin + '/v1/' + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + owner,
          Origin: origin,
          ...(data ? { 'Idempotency-Key': randomUUID(), 'Content-Type': 'application/json' } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      })
      assert.equal(response.status, 200, path)
      return response.json()
    }
    const overview = async () => (await request('me/activity/all/0')).items.map((s) => s.project)
    const command = (id, data) => request('projects/' + id + '/commands', data)
    const baseline = '个人工作区'
    const initial = '试点项目'
    const renamed = '订单中心'
    const draft = '未发送的默认工作区草稿'
    const otherDraft = '新项目的独立草稿'
    await command('VO', { type: 'session.create', title: '个人对话', agentIds: ['steward'] })
    await page.goto(origin)
    await page.locator('input[name=key]').fill(owner)
    await click('连接')
    await composer.fill(draft)
    await click('项目插件')
    await click('信任并启用 执行提醒')
    await expect(button(page, '停用 执行提醒')).toBeVisible()
    await page.keyboard.press('Escape')
    await manage(baseline)
    await click('创建项目')
    await expect(edit).toBeFocused()
    await edit.fill('名'.repeat(121))
    await expect(button(page, '创建并进入')).toBeDisabled()
    await edit.fill(initial)
    // Deliberately lose the successful write response. Recover with the same receipt.
    const endpoint = origin + '/v1/personal/projects'
    await page.route(
      endpoint,
      async (route) => {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        await route.abort('failed')
      },
      { times: 1 },
    )
    await page.keyboard.press('Enter')
    await click('重试上次操作')
    await expect(switcher(initial)).toBeVisible()
    const rows = (await request('personal/projects')).projects
    assert.equal(rows.length, 1)
    const { id } = rows[0]
    assert.match(id, /^P[0-9a-f]{32}$/)
    const keyName = 'node.' + id + '.key'
    assert.equal(lstatSync(join(dir, keyName)).mode & 0o777, 0o600)
    assert.equal(readdirSync(dir).filter((n) => /^node\.P/.test(n)).length, 1)
    const space = await request('projects/' + id + '/space')
    assert.equal(space.sessions.length, 0)
    assert.deepEqual(
      space.agents.map((a) => a.id),
      ['steward'],
    )
    await expect(button(page, '插件命令')).toHaveCount(0)
    const intro = page.getByLabel('起步草稿')
    await intro.fill('新项目的起步草稿')
    await switcher(initial).click()
    await click(baseline + ' VO')
    await expect(composer).toHaveValue(draft)
    await expect(intro).toHaveCount(0)
    await switcher(baseline).click()
    await click(initial + ' ' + id)
    await expect(intro).toHaveValue('新项目的起步草稿')
    await button(page.getByRole('main'), '接入执行节点').click()
    const guide = page.getByRole('dialog', { name: '接入执行节点' })
    await expect(guide.getByText(keyName, { exact: true })).toBeVisible()
    await expect(guide.getByText(id, { exact: true })).toBeVisible()
    await expect(guide).not.toContainText(owner)
    await page.keyboard.press('Escape')
    await button(page.getByRole('main'), '新建对话').click()
    await click('创建对话')
    await expect(composer).toHaveValue('新项目的起步草稿')
    await composer.fill(otherDraft)
    assert.deepEqual((await overview()).sort(), [id, 'VO'].sort())

    await page.setViewportSize(mobile)
    await page.emulateMedia({ colorScheme: 'dark' })
    await manage(initial)
    await modal.getByText('执行节点配置', { exact: true }).click()
    await expect(modal.getByText(keyName, { exact: true })).toBeVisible()
    await fits()
    await click('重命名 ' + initial)
    await edit.fill(baseline)
    await click('保存名称')
    await expect(modal.getByRole('alert')).toContainText('重复')
    await edit.fill(renamed)
    // Lose only the following profile read. A refresh must not repeat the rename.
    await page.route(origin + '/v1/me', (route) => route.abort('failed'), { times: 1 })
    await click('保存名称')
    await expect(modal.getByRole('alert')).toContainText('操作已保存')
    await click('刷新个人项目')
    await expect(button(page, '归档 ' + renamed)).toBeVisible()
    assert.equal((await request('personal/projects')).projects[0].revision, 2)
    await page.keyboard.press('Escape')
    await expect(button(page, '管理个人项目')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(switcher(renamed)).toBeVisible()
    await expect(composer).toHaveValue(otherDraft)

    const session = (await request('projects/' + id + '/space')).sessions[0]
    const turn = await command(id, { type: 'turn.send', id: session.id, text: '排队中的模拟消息' })
    await manage(renamed)
    await click('归档 ' + renamed)
    await expect(button(page, '取消归档')).toBeFocused()
    await click('确认归档')
    await expect(modal.getByRole('alert')).toContainText('排队')
    await fits()
    await command(id, { type: 'turn.cancel', id: turn.id })
    await click('确认归档')
    await expect(switcher(baseline)).toBeVisible()
    await expect(composer).toHaveValue(draft)
    assert.deepEqual(await overview(), ['VO'])
    assert.deepEqual(
      (await request('me')).projects.map((p) => p.id),
      ['VO'],
    )
    await page.setViewportSize(desktop)
    await page.emulateMedia({ colorScheme: 'light' })
    await click('项目插件')
    await expect(button(page, '停用 执行提醒')).toBeVisible()
    await page.keyboard.press('Escape')
    await manage(baseline)
    await click('恢复并进入 ' + renamed)
    await expect(switcher(renamed)).toBeVisible()
    assert.deepEqual((await overview()).sort(), [id, 'VO'].sort())
    await expect(composer).toHaveValue(otherDraft)
    assert.deepEqual(
      (await request('projects/' + id + '/space')).sessions.map((s) => s.id),
      [session.id],
    )
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

// Use only the private directory created for this test. The ordinary lab Host
// is environment-configured and must never advertise project management.
export async function verifyProjects({ kind, tmp, web, origin: explicit, admin }) {
  const response = await fetch(explicit + '/v1/me', {
    headers: { authorization: 'Bearer ' + admin },
  })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).personalProjects, undefined)
  if (kind !== 'local' || process.platform === 'win32') return
  const dir = join(tmp, 'personal projects')
  const bin = resolve('crates/local-host/target/debug/vibeone-local')
  execFileSync(bin, ['init', dir], { env: {}, stdio: 'pipe' })
  const owner = readFileSync(join(dir, 'owner.key'), 'utf8').trim()
  const reservation = createServer()
  reservation.listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const listen = '127.0.0.1:' + reservation.address().port
  const origin = 'http://' + listen
  const closed = once(reservation, 'close')
  reservation.close()
  await closed
  const host = spawn(bin, ['serve', dir], {
    env: { CHAT_WEB: web, CHAT_LISTEN: listen, CHAT_ORIGIN: origin },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const stopped = once(host, 'exit')
  let output = ''
  host.stderr.on('data', (part) => {
    output += String(part)
  })
  try {
    for (let n = 0; n < 150; n++) {
      if (host.exitCode !== null || host.signalCode)
        throw Error('Personal project Host startup failed')
      if (output.includes('VibeOne local Host listening on ' + listen + '\n')) {
        await exercise({ origin, owner, dir })
        return
      }
      await delay(40)
    }
    throw Error('Personal project Host startup timeout')
  } finally {
    if (host.exitCode === null && !host.signalCode) host.kill('SIGTERM')
    const timer = setTimeout(() => host.kill('SIGKILL'), 5000)
    try {
      await stopped
    } finally {
      clearTimeout(timer)
    }
  }
}
