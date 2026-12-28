import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => button(page, name).click()
const visible = (locator) => expect(locator).toBeVisible({ timeout: 12000 })

async function fits(page) {
  assert.ok(
    await page.evaluate(() => {
      const dialog = document.querySelector('.sheet:has(.device-panel)')
      return (
        dialog &&
        dialog.scrollWidth <= dialog.clientWidth + 1 &&
        document.documentElement.scrollWidth <= window.innerWidth + 1
      )
    }),
    'Device panel must fit the viewport',
  )
}

// Two isolated browser contexts use a throwaway project and no model or native bridge.
export async function verifyDevices({ origin, admin, kind }) {
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    if (kind === 'local') {
      const { verifyDeviceAddress } = await import('./chat-device-address.mjs')
      await verifyDeviceAddress(browser)
    }
    const owner = await browser.newPage({ viewport: { width: 1180, height: 810 } })
    const phone = await browser.newPage({
      viewport: { width: 320, height: 660 },
      colorScheme: kind === 'local' ? 'dark' : 'light',
    })
    const faults = []
    for (const page of [owner, phone]) {
      page.setDefaultTimeout(12000)
      page.on('pageerror', () => faults.push('page error'))
    }
    let deviceToken = ''
    phone.on('request', (request) => {
      const url = new URL(request.url())
      if (!url.pathname.startsWith('/v1/')) return
      const header = request.headers().authorization ?? ''
      if (url.origin !== origin || url.search || !url.pathname.startsWith('/v1/devices/'))
        faults.push('device called a primary route')
      if (url.pathname.endsWith('/claim')) {
        if (header) faults.push('claim carried authorization')
      } else if (!/^Device [a-f0-9]{64}$/.test(header)) faults.push('wrong device authorization')
      else deviceToken = header.slice(7)
    })

    const title = '本人设备验证 ' + randomUUID().slice(0, 8)
    const message = '进度文本 <b>保持原样</b>'
    async function command(data) {
      const response = await fetch(origin + '/v1/projects/VO/commands', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + admin,
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': randomUUID(),
        },
        body: JSON.stringify(data),
      })
      assert.equal(response.status, 200, data.type)
      return (await response.json()).id
    }
    const id = await command({ type: 'session.create', title, agentIds: ['steward'] })
    await command({ type: 'session.pause', id, value: true })
    await command({ type: 'turn.send', id, text: message, agentId: 'steward' })

    await owner.goto(origin)
    await owner.locator('input[name=key]').fill(admin)
    await click(owner, '连接')
    await owner.getByRole('button', { name: /^设置(?: |$)/ }).click()
    await click(owner, '我的设备')
    await visible(owner.getByText(/当前地址指向本机，手机无法连接/))
    await expect(button(owner, '添加设备')).toBeEnabled()
    await expect(button(owner, '显示站点二维码')).toHaveCount(0)
    await click(owner, '添加设备')
    const output = owner.getByLabel('配对码', { exact: true })
    await visible(output)
    await fits(owner)
    const code = await output.innerText()
    assert.ok(/^[A-F0-9]{4}( [A-F0-9]{4}){4}$/.test(code), 'Pairing code has five groups')

    await phone.goto(origin)
    await click(phone, '使用配对码')
    await expect(button(phone, '显示站点二维码')).toHaveCount(0)
    await fits(phone)
    await phone.getByLabel('设备名称').fill('本人的手机')
    await phone.getByLabel('20 位配对码').fill(code)
    await phone.keyboard.press('Enter')
    const verify = phone.getByLabel('验证码', { exact: true })
    await visible(verify)
    const value = await verify.innerText()
    assert.ok(/^[A-F0-9]{4} [A-F0-9]{4}$/.test(value), 'Confirmation has two groups')
    await fits(phone)
    await expect(phone.getByText(title)).toHaveCount(0)
    await click(owner, '刷新设备')
    const field = owner.getByLabel('输入另一台设备上的 8 位验证码')
    await visible(field)
    await owner.setViewportSize({ width: 320, height: 720 })
    await fits(owner)
    await field.fill(value)
    await click(owner, '刷新设备')
    assert.ok((await field.inputValue()) === value, 'Refreshing preserves verification input')
    await field.focus()
    await owner.keyboard.press('Enter')
    await visible(owner.getByText('已确认，另一台设备可以只读浏览。'))
    const row = phone.getByText(title, { exact: true })
    await visible(row)
    await row.click()
    await visible(phone.getByText(message, { exact: true }))
    await fits(phone)
    await expect(phone.getByRole('dialog').locator('input,textarea,[contenteditable]')).toHaveCount(
      0,
    )
    assert.ok(deviceToken.length === 64, 'Device authorization was used')
    for (const page of [owner, phone]) {
      const stored = await page.evaluate(() =>
        JSON.stringify([localStorage, sessionStorage, document.cookie, location.href]),
      )
      for (const secret of [admin, code, value, deviceToken])
        assert.ok(!stored.includes(secret), 'Credentials and codes must stay volatile')
    }
    await phone.context().setOffline(true)
    await visible(phone.getByText('连接中断，恢复后会自动重试。'))
    await expect(phone.getByText(message)).toHaveCount(0)
    await phone.context().setOffline(false)
    await visible(phone.getByText(message, { exact: true }))
    await click(phone, '返回')
    await visible(row)
    await click(owner, '撤销')
    await click(owner, '确认撤销此设备')
    await visible(owner.getByText('已撤销该设备。'))
    await visible(phone.getByText('设备授权已撤销或已过期，请重新配对。'))
    await expect(row).toHaveCount(0)
    await phone.keyboard.press('Escape')
    await expect(button(phone, '使用配对码')).toBeFocused()
    await owner.setViewportSize({ width: 1180, height: 810 })
    await owner.keyboard.press('Escape')
    await expect(button(owner, '我的设备')).toBeFocused()
    assert.deepEqual(faults, [])
    await command({ type: 'session.clear', id, turnCount: 1 })
    await command({ type: 'session.archive', id, value: true })
  } finally {
    await browser.close()
  }
}
