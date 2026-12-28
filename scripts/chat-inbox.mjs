import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyInbox(env) {
  return scenario(
    env,
    async ({
      command,
      agent,
      poll,
      beat,
      finish,
      page,
      login,
      viewer,
      button,
      click,
      modal,
      fits,
    }) => {
      const a = await agent('claude')
      const sid = await command({ type: 'session.create', title: '单次确认验证', agentIds: [a] })
      const id = await command({ type: 'turn.send', id: sid, text: '逐项核对' })
      const job = await poll()
      assert.equal(id, job.id)
      const options = [
        { label: '递增间隔', description: '降低峰值' },
        { label: '固定间隔', description: '对照' },
      ]
      const q = { question: '哪个方案？<b>纯文本</b>', multiSelect: false, options }
      const ask = {
        id: randomUUID(),
        tool: 'AskUserQuestion',
        questions: [
          q,
          { ...q, multiSelect: true, question: '哪些目标？' },
          { ...q, question: '文字补充？' },
        ],
      }
      await beat(job, ask)
      await page.addInitScript(() => {
        window.vibeonePanel = {
          context: (value) => {
            window.traceHint = value
          },
          clear: () => {
            window.traceHint = undefined
          },
          toggle: () => {},
        }
      })
      const hint = () => page.evaluate(() => window.traceHint)
      await login()
      await expect.poll(hint).toMatchObject({ session: sid, running: true, waiting: true })
      expect(Object.keys(await hint()).sort()).toEqual([
        'dark',
        'project',
        'revision',
        'running',
        'session',
        'user',
        'waiting',
      ])
      await click('查看待办')
      await expect(button('关闭')).toBeFocused()
      await expect(modal).toContainText(q.question)
      await expect(modal.locator('b')).toHaveCount(0)
      await expect(button('提交回答')).toBeDisabled()
      const fields = modal.locator('fieldset')
      await fields.first().getByRole('radio').first().check()
      await fields.nth(1).getByRole('checkbox').first().check()
      await fields.nth(1).getByRole('checkbox').nth(1).check()
      await fields.last().getByLabel('自己填写').check()
      const answer = page.getByLabel('第 3 题的补充回答')
      await answer.fill('一'.repeat(342))
      await expect(button('提交回答')).toBeDisabled()
      await answer.fill('仅作测试')
      await answer.press('Enter')
      await expect(button('提交回答')).toBeInViewport({ ratio: 1 })
      await expect(modal.getByRole('timer')).toBeInViewport({ ratio: 1 })
      await expect(modal).toBeVisible()
      assert.deepEqual(await beat(job, ask), { cancel: false })
      await fits()
      await click('提交回答')
      await expect(modal).toHaveCount(0)
      assert.deepEqual((await beat(job, ask)).decision, {
        id: ask.id,
        allow: true,
        answers: [{ choices: [0] }, { choices: [0, 1] }, { text: '仅作测试' }],
      })
      const edit = {
        id: randomUUID(),
        tool: 'Edit',
        path: 'src/api/' + 'long-path-'.repeat(7) + 'index.ts',
        all: true,
        bytes: 403,
        removed: 12,
      }
      await beat(job, edit)
      await page.setViewportSize({ width: 320, height: 615 })
      await click('查看待办')
      await expect(modal).toContainText(edit.path)
      await expect(modal).toContainText('替换所有匹配项')
      await fits()
      await page.keyboard.press('Escape')
      assert.deepEqual(await beat(job, edit), { cancel: false })
      await click('查看待办')
      await click('拒绝')
      await expect(modal).toHaveCount(0)
      assert.equal((await beat(job, edit)).decision.allow, false)
      const write = { ...edit, id: randomUUID(), tool: 'Write', all: false, removed: 0 }
      await beat(job, write)
      await click('查看待办')
      await expect(modal).toContainText('覆盖整个文件')
      await click('仅允许这一次')
      await expect(modal).toHaveCount(0)
      assert.deepEqual((await beat(job, write)).decision, { allow: true, id: write.id })
      const race = { ...write, id: randomUUID() }
      await beat(job, race)
      await click('查看待办')
      await expect(button('仅允许这一次')).toBeVisible()
      await command({ type: 'turn.respond', id, requestId: race.id, allow: false })
      assert.equal((await beat(job, race)).decision.allow, false)
      const late = { ...edit, id: randomUUID() }
      await beat(job, late)
      await expect(modal).toContainText('已处理或失效')
      await expect(button('仅允许这一次')).toHaveCount(0)
      await click('查看下一条待办')
      await expect(button('仅允许这一次')).toBeVisible()
      await command({ type: 'turn.cancel', id })
      await expect(button('仅允许这一次')).toHaveCount(0)
      assert.deepEqual(await beat(job, late), { cancel: true })
      await finish(job)
      await expect
        .poll(hint, { timeout: 9500 })
        .toMatchObject({ session: sid, running: false, waiting: false })
      assert.ok(
        !(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes(
          '仅作测试',
        ),
      )
      await page.setViewportSize({ width: 1280, height: 760 })
      await login(viewer)
      await expect(button('我的待办')).toHaveCount(0)
      await expect.poll(hint).toMatchObject({ session: sid, running: false })
      expect(await hint()).not.toHaveProperty('waiting')
      await command({ type: 'session.archive', id: sid, value: true })
    },
  )
}
