// Synthetic SDK checks. The browser scenarios below exercise the independent
// staged bundles against the real IndexedDB bridge in a disposable profile.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { AppRuntime } from '../packages/plugin-sdk/src/app.ts'
import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export async function fixture(name) {
  const dir = new URL('../examples/chat-plugins/' + name + '/', import.meta.url)
  const meta = JSON.parse(readFileSync(new URL('plugin.json', dir), 'utf8'))
  const { default: definition } = await import(new URL('app.mjs', dir))
  assert.deepEqual(meta.permissions, ['storage.local'])
  const runtime = new AppRuntime()
  const state = {
    record: { revision: null, value: null },
    reads: 0,
    writes: 0,
    refreshes: 0,
    opens: 0,
  }
  const forbidden = () => assert.fail('Unexpected service access')
  const host = {
    ui: {
      element: (tag, props, ...children) => ({ tag, props: props ?? {}, children }),
      refresh: () => state.refreshes++,
      openPanel(key, params) {
        assert.equal(key, 'detail')
        assert.deepEqual(params, {})
        state.opens++
      },
      notify: forbidden,
    },
    workbench: {
      snapshot: forbidden,
      subscribe: forbidden,
      async request(key, body) {
        if (key === 'storage.read') {
          assert.equal(body, undefined)
          state.reads++
          if (state.read) return state.read
          return structuredClone(state.record)
        }
        assert.equal(key, 'storage.write')
        assert.deepEqual(Object.keys(body).sort(), ['expected', 'value'])
        if (state.offline) throw Error('synthetic-private-failure')
        if (state.invalid) return { revision: 'wrong', value: { version: 1, items: [] } }
        if (state.record.revision !== body.expected) throw Error('其他窗口已修改记录。')
        state.record = { revision: String(++state.writes), value: structuredClone(body.value) }
        return structuredClone(state.record)
      },
    },
    composer: { insertText: forbidden, submit: forbidden },
    invokeWorker: forbidden,
  }
  const registration = await runtime.prepare(
    { pluginId: meta.id, generation: 1, version: meta.version },
    definition,
    host,
    [
      ...meta.commands.map((x) => ({ ...x, kind: 'app.command' })),
      ...meta.panels.map((x) => ({ ...x, kind: 'app.panel' })),
    ],
  )
  runtime.publish(registration)
  const render = () => registration.panels.get('detail')({})
  function nodes(row) {
    return row?.tag ? [row, ...row.children.flatMap(nodes)] : []
  }
  function find(label) {
    const obj = nodes(render()).find(
      ({ props, tag, children }) =>
        (props['aria-label'] ?? (tag === 'button' && children[0])) === label,
    )
    assert.ok(obj, 'Expected ' + label)
    return obj.props
  }
  const click = async (label) => {
    const props = find(label)
    assert.ok(!props.disabled, label + ' is disabled')
    props.onClick()
    await flush()
  }
  const fill = (label, value) => find(label).onChange({ currentTarget: { value } })
  const run = async () => {
    await registration.commands.get('run')()
    await flush()
  }
  const close = () => runtime.emit('chat.commands.closed', null)
  const disable = () => runtime.unload(meta.id)
  async function rejectReplacement() {
    await assert.rejects(
      runtime.prepare(
        { ...registration.identity, generation: 2 },
        {
          apiVersion: '0.1',
          activate() {
            throw Error('damaged update')
          },
        },
        host,
        [],
      ),
      /damaged update/,
    )
    assert.equal(runtime.snapshot()[0], registration)
  }
  const output = () => JSON.stringify(render())
  assert.equal(state.reads, 0)
  assert.equal(render(), null)
  return { state, find, click, fill, run, close, disable, output, render, rejectReplacement }
}

export async function checkLocalApp(name, create, body, save) {
  const { state, run, find, click, fill, close, disable, render, output, rejectReplacement } =
    await fixture(name)
  const first = Promise.withResolvers()
  state.read = first.promise
  await run()
  assert.equal(state.opens, 1)
  assert.match(output(), /正在读取/)
  close()
  const count = state.refreshes
  first.resolve({ revision: null, value: null })
  await flush()
  assert.equal(state.refreshes, count)
  assert.equal(render(), null)
  state.read = { revision: 'bad', value: { version: 999, items: [] } }
  await run()
  assert.match(output(), /不兼容/)
  state.read = undefined
  await click('重试读取')
  await click(create)
  await click(save)
  assert.match(output(), /请填写标题/)
  fill('标题', '我的输入')
  fill(body, ' <img onerror="x"> ')
  state.offline = true
  await click(save)
  assert.equal(state.writes, 0)
  assert.doesNotMatch(output(), /synthetic-private-failure/)
  assert.equal(find('标题').value, '我的输入')
  state.offline = false
  state.invalid = true
  await click(save)
  assert.equal(find('标题').value, '我的输入')
  await rejectReplacement()
  assert.equal(find('标题').value, '我的输入')
  state.invalid = false
  await click(save)
  assert.equal(state.writes, 1)
  const prior = structuredClone(state.record)
  await click('编辑 我的输入')
  fill(body, '另一个窗口')
  state.record.revision = 'different-window'
  await click(save)
  assert.match(output(), /其他窗口/)
  assert.equal(state.writes, 1)
  await click('载入最新并保留副本')
  assert.equal(find('标题').value, '我的输入（副本）')
  assert.equal(find(body).value, '另一个窗口')
  await click(save)
  assert.equal(state.writes, 2)
  assert.equal(state.record.value.items.length, 2)
  assert.deepEqual(state.record.value.items[1], prior.value.items[0])
  await click('编辑 我的输入')
  const stale = find(save).onClick
  close()
  await run()
  stale()
  await flush()
  assert.equal(state.writes, 2)
  // Fill the 512 KiB local record using synthetic multibyte text. The
  // overflowing draft stays intact without invoking another storage write.
  const value = '字'.repeat(16000)
  for (let n = 0; n < 11; n++) {
    await click(create)
    fill('标题', '空间测试 ' + n)
    fill(body, value)
    await click(save)
  }
  assert.match(output(), /512 KiB/)
  assert.equal(find(body).value, value)
  assert.equal(state.writes, 12)
  await disable()
  assert.equal(render(), null)
  stale()
  assert.equal(state.writes, 12)
}

export async function verifyJournalModule() {
  await checkLocalApp('journal', '新建笔记', '正文', '保存记录')
  const { state, run, find, click, fill, disable, output } = await fixture('journal')
  await run()
  await click('新建片段')
  fill('标题', '发布前')
  fill('正文', '  first\n   second  ')
  await click('保存记录')
  await click('收藏 发布前')
  await click('收藏')
  fill('搜索记录', 'SECOND')
  await click('手动复制 发布前')
  assert.equal(find('可复制文本').value, '  first\n   second  ')
  await click('返回列表')
  fill('搜索记录', '无匹配')
  assert.match(output(), /没有匹配/)
  fill('搜索记录', '')
  await click('编辑 发布前')
  await click('删除')
  await click('取消')
  assert.equal(state.record.value.items.length, 1)
  await click('删除')
  await click('确认')
  assert.equal(state.record.value.items.length, 0)
  await disable()
  await tableModule()
}

async function tableModule() {
  const { state, run, find, click, fill, disable, output } = await fixture('journal')
  await run()
  await click('新建表格')
  fill('标题', '记录表')
  await click('保存记录')
  assert.match(output(), /至少一个数据格/)
  assert.equal(state.writes, 0)
  fill('第 1 列标题', '时间')
  fill('第 1 行第 1 列', '下午')
  await click('添加行')
  await click('添加列')
  fill('第 2 行第 3 列', '保留')
  await click('移除第 3 列')
  await click('取消')
  assert.equal(find('第 2 行第 3 列').value, '保留')
  await click('移除第 2 行')
  await click('确认')
  await click('移除第 3 列')
  await click('确认')
  assert.equal(find('移除第 1 行').disabled, true)
  await click('保存记录')
  await click('手动复制 记录表')
  assert.equal(find('可复制文本').value, '时间\t说明\n下午\t')
  await click('返回列表')
  state.record.value.items[0].body[1].pop()
  await run()
  assert.match(output(), /不兼容/)
  assert.equal(state.writes, 1)
  await disable()
}

export async function checkRetention(name, label, { click, button, modal }) {
  await click('返回项目插件')
  await click('停用 ' + name)
  await click('管理本地数据 ' + name)
  await expect(modal).toContainText('清除' + name + '的本地数据？')
  await click('返回')
  await click('信任并启用 ' + name)
  await click('打开' + name)
  await expect(button(label)).toBeVisible()
  await click('返回项目插件')
  await click('停用 ' + name)
  await click('管理本地数据 ' + name)
  await click('确认清除')
  await expect(modal).toContainText('已清除本地记录。')
  await click('返回')
  await click('管理本地数据 ' + name)
  await expect(modal).toContainText('当前项目尚无本地记录。')
  await click('关闭')
}

export async function verifyJournal(env) {
  await verifyJournalModule()
  await scenario(env, async (ctx) => {
    const { page, login, click, button, modal, fits } = ctx
    const body = '  发布说明\n  <b>待核对</b>  '
    const title = page.getByLabel('标题', { exact: true })
    const field = page.getByLabel('正文', { exact: true })
    await login()
    await click('项目插件')
    await click('信任并启用 随手记')
    await click('打开随手记')
    await expect(modal).toContainText('还没有记录')
    await click('新建片段')
    await title.fill('发布前')
    await field.fill(body)
    await click('保存记录')
    await click('收藏 发布前')
    await click('收藏')
    await page.getByLabel('搜索记录').fill('待核对')
    await expect(button('取消收藏 发布前')).toBeVisible()
    await expect(modal.locator('article b')).toHaveCount(0)
    await click('手动复制 发布前')
    const readOnly = page.getByLabel('可复制文本')
    await expect(readOnly).toHaveValue(body)
    await expect(readOnly).toBeFocused()
    assert.ok(await readOnly.evaluate((el) => el.readOnly && el.selectionEnd === el.value.length))
    await click('返回列表')
    await click('全部')
    await page.getByLabel('搜索记录').fill('')
    await click('新建笔记')
    await title.fill('待办摘要')
    await field.fill('原文')
    await click('保存记录')
    await click('编辑 待办摘要')
    await field.fill('此窗口的未保存编辑')
    const other = await page.context().newPage()
    other.setDefaultTimeout(8000)
    try {
      const select = (name) => other.getByRole('button', { name, exact: true }).click()
      await other.goto(env.origin)
      await other.locator('input[name=key]').fill(env.admin)
      await select('连接')
      await select('项目插件')
      await select('打开随手记')
      await select('编辑 待办摘要')
      await other.getByLabel('正文', { exact: true }).fill('另一窗口的更新')
      await select('保存记录')
      await expect(other.getByRole('dialog')).toContainText('已保存到本机')
    } finally {
      await other.close()
    }
    await click('保存记录')
    await expect(modal).toContainText('其他窗口已修改记录')
    await expect(field).toHaveValue('此窗口的未保存编辑')
    await click('载入最新并保留副本')
    await expect(title).toHaveValue('待办摘要（副本）')
    await click('保存记录')
    await expect(button('编辑 待办摘要（副本）')).toBeVisible()
    await expect(modal).toContainText('另一窗口的更新')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 320, height: 680 })
    await fits()
    await click('新建表格')
    await title.fill('维护窗口')
    await page.getByLabel('第 1 列标题').fill('环境')
    await page.getByLabel('第 1 行第 1 列').fill('预发布')
    await click('添加列')
    await click('添加行')
    await page.getByLabel('第 2 行第 3 列').fill('专属单元格')
    await fits()
    await click('移除第 2 行')
    await click('取消')
    await expect(page.getByLabel('第 2 行第 3 列')).toHaveValue('专属单元格')
    await click('保存记录')
    await click('表格')
    await page.getByLabel('搜索记录').fill('专属单元格')
    await click('手动复制 维护窗口')
    await expect(readOnly).toHaveValue('环境\t说明\t列 3\n预发布\t\t\n\t\t专属单元格')
    await click('返回列表')
    await page.getByLabel('搜索记录').fill('')
    await click('全部')
    await page.setViewportSize({ width: 1280, height: 760 })
    await click('编辑 发布前')
    await field.fill('关闭前未保存')
    await page.keyboard.press('Escape')
    await expect(modal).toHaveCount(0)
    await click('项目插件')
    await click('打开随手记')
    await click('编辑 发布前')
    await expect(field).toHaveValue(body)
    await click('返回列表')
    await checkRetention('随手记', '编辑 发布前', ctx)
  })
}
