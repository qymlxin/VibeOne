import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'

export async function verifyLibrary({ tmp, origin, admin, kind }) {
  if (kind !== 'local') return
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(tmp, 'chat.sqlite'))
  const id = randomUUID()
  try {
    db.exec(readFileSync('crates/history-import/src/library.sql', 'utf8'))
    db.prepare(
      "INSERT INTO vo_library VALUES(?,'TEST','alice','历史群聊样例','group',100,14,'test-only')",
    ).run(id)
    const next = db.prepare("INSERT INTO vo_library_entries VALUES(?,?,'agent',100,'评审员',2,?,?)")
    for (let i = 1; i <= 13; i++) {
      const text = '核对重试 ' + i + ' <img src="invalid">'
      next.run(id, i, text, Buffer.byteLength(text))
    }
    db.prepare(
      "INSERT INTO vo_library_entries VALUES(?,14,'attachment',101,'时序图.png',0,'',8192)",
    ).run(id)
  } finally {
    db.close()
  }
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6500)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    const box = page.locator('.box textarea')
    await page.goto(origin)
    await page.locator('input[name=key]').fill(admin)
    await click('连接')
    await click('切换项目，当前 VibeOne')
    await page.getByRole('button', { name: '实验空间 TEST', exact: true }).click()
    await click('个人资料库')
    await page.getByRole('button', { name: /历史群聊样例/ }).click()
    await expect(page.locator('.vo-reader article')).toHaveCount(12)
    await expect(page.locator('.vo-reader img')).toHaveCount(0)
    await click('下一页')
    await expect(page.locator('.vo-reader')).toContainText('时序图.png')
    await click('选取原文')
    const input = page.getByLabel('引用内容', { exact: true })
    await expect(input).toHaveValue(/核对重试 13/)
    await input.fill('界'.repeat(11000))
    await expect(page.getByRole('button', { name: '新建对话并引用' })).toBeDisabled()
    await input.fill('已检查的资料')
    await click('新建对话并引用')
    await click('创建对话')
    await expect(box).toHaveValue('已检查的资料')
    await click('个人资料库')
    await page.getByRole('button', { name: /历史群聊样例/ }).click()
    await page.getByRole('button', { name: '选取原文' }).first().click()
    await input.fill('第二段摘录')
    await click('加入当前草稿')
    await expect(box).toHaveValue('已检查的资料\n第二段摘录')
    const space = await fetch(origin + '/v1/projects/TEST/space', {
      headers: { authorization: 'Bearer ' + admin },
    }).then((r) => r.json())
    assert.equal(space.sessions.find((s) => s.title === '管家')?.turnCount, 0)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
