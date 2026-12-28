import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'

const button = (root, name) => root.getByRole('button', { name, exact: true })

async function queueScenario({ page, click, command, request }) {
  const id = await command({ type: 'session.create', agentIds: ['steward'], title: '队列调序' })
  await command({ type: 'session.pause', id, value: true })
  const send = (text) => command({ type: 'turn.send', id, text })
  const first = await send('第一条')
  const second = await send('第二条')
  const third = await send('第三条')
  const sheet = page.getByRole('dialog')
  const queue = async () => (await request('resources/queue/' + id)).items
  const open = async () => {
    await click('管理 队列调序')
    await click('执行队列')
  }
  await open()
  await button(sheet, '下移 #1').focus()
  await page.keyboard.press('Enter')
  await expect(sheet.locator('li').first()).toContainText('第二条')
  await click('恢复顺序')
  await expect(sheet.locator('li').first()).toContainText('第一条')
  await sheet.locator('.queue-grip').nth(2).dragTo(sheet.locator('li').first())
  await expect(sheet.locator('li').first()).toContainText('第三条')
  await click('保存顺序')
  await expect(sheet).toHaveCount(0)
  assert.deepEqual(
    (await queue()).map((t) => t.id),
    [third, first, second],
  )
  await open()
  await click('修改 #1')
  await page.getByLabel('排队消息', { exact: true }).fill('修改后的文字')
  await click('保存修改')
  await expect(sheet).toHaveCount(0)
  assert.equal((await queue())[1].text, '修改后的文字')
  await open()
  await click('上移 #1')
  await send('来自另一台客户端')
  await expect(sheet.getByRole('alert').first()).toContainText('队列已变化', { timeout: 9500 })
  await expect(button(sheet, '保存顺序')).toBeDisabled()
  await click('恢复顺序')
  await click('取消 #2')
  await click('确认取消此条')
  await expect(sheet).toHaveCount(0)
  assert.deepEqual(
    (await queue()).map((t) => t.seq),
    [3, 1, 4],
  )
  await command({ type: 'session.clear', id, turnCount: 4 })
  await command({ type: 'session.archive', id, value: true })
}
async function dispatchScenario({ page, click, command, request }) {
  const agent = await command({
    type: 'agent.create',
    name: '多人验证成员',
    engine: 'claude',
    role: '测试',
  })
  const id = await command({
    type: 'session.create',
    agentIds: ['steward', agent],
    title: '协同评审',
  })
  await command({ type: 'session.pause', id, value: true })
  await page.locator('nav').getByText('协同评审', { exact: true }).click()
  const msg = page.getByLabel('消息', { exact: true })
  await msg.fill('检验评审顺序')
  await click('展开输入区')
  assert.ok((await msg.boundingBox()).height > 170)
  await click('收起输入区')
  const file = page.locator('.box input[type=file]')
  await file.setInputFiles({
    name: 'bad.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('invalid'),
  })
  await expect(page.locator('.compose [role=alert]')).toContainText('请选择')
  await expect(msg).toHaveValue('检验评审顺序')
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1800
    canvas.height = 900
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#255de4'
    ctx.fillRect(0, 0, 900, 900)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await file.setInputFiles({
    name: 'shot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  })
  await click('预览图片 1')
  await expect(page.locator('.vo-picture')).toHaveJSProperty('naturalWidth', 1600)
  await page.keyboard.press('Escape')
  const addFile = async (mode) =>
    msg.evaluate(
      (el, { mode, image }) => {
        const transfer = new DataTransfer()
        transfer.items.add(
          new File([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], '图.png', {
            type: 'image/png',
          }),
        )
        el.dispatchEvent(
          mode === 'paste'
            ? new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                clipboardData: transfer,
              })
            : new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
        )
      },
      { mode, image },
    )
  await addFile('paste')
  await button(page, '移除图片 2').waitFor()
  await addFile('drop')
  await expect(page.locator('.compose [role=alert]')).toContainText('最多添加两张')
  await click('移除图片 2')
  await addFile('drop')
  await button(page, '移除图片 2').waitFor()
  await page.getByLabel('推理强度').selectOption('high')
  await click('选择多位接收者')
  await page.getByRole('checkbox', { name: /多人验证成员/ }).check()
  await click('应用选择')
  await page.setViewportSize({ width: 320, height: 615 })
  await button(page, '打开导航').waitFor()
  const fits = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll('.box,.compose-actions,.sheet')).every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
    )
  await expect.poll(fits).toBe(true)
  await click('发送')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('多人验证成员')
  await expect(sheet).toContainText('分别计费')
  await expect.poll(fits).toBe(true)
  await click('返回修改')
  assert.equal((await request('sessions/' + id)).session.turnCount, 0)
  await expect(msg).toHaveValue('检验评审顺序')
  await msg.press('Enter')
  await click('确认并排队')
  await expect(msg).toHaveValue('')
  const { turns } = await request('sessions/' + id)
  assert.deepEqual(
    turns.map((t) => t.agentId),
    ['steward', agent],
  )
  assert.deepEqual(
    turns.map((t) => t.dispatch.effort),
    ['high', 'high'],
  )
  await expect(page.locator('#turn-2')).toContainText('指派 2/2')
  assert.deepEqual(
    turns.map((t) => t.dispatch.images),
    [2, 2],
  )
  assert.ok(!JSON.stringify(turns).includes('/9j/'))
  await expect(page.locator('.vo-thumb')).toHaveCount(0)
  await page.locator('#turn-2').getByRole('button', { name: '查看图片 · 2' }).click()
  await expect(page.locator('.vo-picture')).toHaveJSProperty('naturalWidth', 1600)
  await click('下一张')
  await expect(sheet).toContainText('2 / 2')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 760 })
  await command({ type: 'session.clear', id, turnCount: 2 })
  await command({ type: 'session.archive', id, value: true })
}

export async function verifyWorkbenchUI({ origin, peer, admin }) {
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    const click = (name) => button(page, name).click()
    const request = async (path, cmd) => {
      const res = await fetch(peer + '/v1/projects/VO/' + path, {
        method: cmd ? 'POST' : 'GET',
        headers: {
          authorization: 'Bearer ' + admin,
          Origin: peer,
          ...(cmd ? { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } : {}),
        },
        body: cmd ? JSON.stringify(cmd) : undefined,
      })
      assert.equal(res.status, 200, path + ' ' + cmd?.type)
      return res.json()
    }
    const command = async (cmd) => (await request('commands', cmd)).id
    await page.goto(origin)
    await page.locator('input[name=key]').fill(admin)
    await click('连接')
    await page.locator('header').waitFor()
    await queueScenario({ page, click, command, request })
    await dispatchScenario({ page, click, command, request })
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
