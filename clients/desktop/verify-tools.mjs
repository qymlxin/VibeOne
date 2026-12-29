import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron } from 'playwright'
import binary from 'electron'
import { Resvg } from '@resvg/resvg-js'

const root = fileURLToPath(new URL('./', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'vo-tool-check-'))
const packaged = process.argv.includes('--packaged')
const packageDir = join(root, 'dist/workspace', 'VibeOne-' + process.platform + '-' + process.arch)
const executablePath = packaged
  ? join(
      packageDir,
      process.platform === 'darwin' ? 'VibeOne.app/Contents/MacOS/VibeOne' : 'VibeOne',
    )
  : binary
const project = join(dir, '工程 one'),
  second = join(dir, 'two')
const server = createServer((_, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(
    '<title>Host</title><button onclick="vibeonePanel.toggle()">Local</button><script>vibeonePanel.context({user:"tester",project:"VO",session:"one",revision:1,dark:false})</script>',
  )
})
const preview = createServer((_, res) => res.end('<title>Preview</title><p>sample</p>'))
async function start(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
let app, panel
async function shot(name) {
  if (process.env.VO_SCREEN)
    await panel.screenshot({ path: join(process.env.VO_SCREEN, name + '.png'), scale: 'css' })
}
const env = {
  PATH: process.env.PATH,
  HOME: dir,
  TMPDIR: dir,
  LANG: 'en_US.UTF-8',
  VIBEONE_TOOLS: '1',
}
let errors = []
try {
  mkdirSync(project)
  mkdirSync(second)
  const git = (...args) => execFileSync('/usr/bin/git', args, { cwd: project, env })
  git('init', '-q', '-b', 'main')
  const file = join(project, 'README.md')
  writeFileSync(file, 'first line\n')
  git('add', 'README.md')
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=demo@example.invalid',
    'commit',
    '-qm',
    'sample baseline',
  )
  git('worktree', 'add', '-q', '-b', 'review', second)
  writeFileSync(join(second, 'README.md'), 'linked change\n')
  writeFileSync(file, 'index change\n')
  git('add', 'README.md')
  writeFileSync(file, 'working change\n')
  writeFileSync(join(project, 'manual.txt'), 'new file\r\n')
  const sample = new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="112"><rect x="0" y="0" width="180" height="112" fill="#2960ff" rx="12"/><circle cx="90" cy="56" r="25" fill="#eef3ff"/></svg>',
  )
  writeFileSync(join(project, 'sample.png'), sample.render().asPng())
  const origin = await start(server)
  const site = await start(preview)
  app = await _electron.launch({
    executablePath,
    chromiumSandbox: true,
    args: ['--user-data-dir=' + join(dir, 'profile'), ...(packaged ? [] : [root])],
    env: { ...env, CHAT_ORIGIN: origin },
    timeout: 18000,
  })
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
      dialog.showMessageBox = async () => ({ response: 1 })
    },
    [project, second],
  )
  const pages = () => app.context().pages()
  for (let i = 0; i < 80 && !pages().some((p) => p.url() === origin + '/'); i++) await wait(100)
  const chat = pages().find((p) => p.url() === origin + '/')
  panel = pages().find((p) => p.url().startsWith('vo-local:'))
  assert.ok(chat && panel, 'Missing views ' + pages().map((p) => p.url()))
  panel.setDefaultTimeout(4500)
  panel.on('pageerror', (e) => errors.push(e.message))
  panel.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 200))
  })
  assert.deepEqual(
    await chat.evaluate(() => [
      typeof window.localPanel,
      typeof window.require,
      Object.keys(window.vibeonePanel).sort(),
    ]),
    ['undefined', 'undefined', ['clear', 'context', 'toggle']],
  )
  await chat.getByText('Local').click()
  const click = (label) => panel.getByRole('button', { name: label, exact: true }).click()
  const visible = (label) => panel.getByText(label, { exact: true }).first().waitFor()
  // The trusted reminder App works without a directory or notification grant.
  // Feed only synthetic observations through the same one-way chat preload.
  {
    let revision = 1
    const signal = async (running, waiting, session = 'one') => {
      await chat.evaluate((data) => window.vibeonePanel.context(data), {
        user: 'tester',
        project: 'VO',
        session,
        revision: ++revision,
        dark: false,
        running,
        waiting,
        title: 'SYNTHETIC_PRIVATE',
      })
      await panel.waitForFunction(
        async (rev) => (await localPanel.call('state')).hint?.revision === rev,
        revision,
      )
    }
    const state = () => panel.evaluate(() => localPanel.call('state'))
    const badge = panel.getByRole('button', { name: '查看本机提醒' })
    const unavailable = () => badge.waitFor({ state: 'detached' })
    const startButton = panel.getByRole('button', { name: '开启本次提醒' })
    const forged = (body) =>
      panel.evaluate(async (params) => {
        const { epoch, current } = await localPanel.call('state')
        await localPanel.call('desktop', epoch, 'alerts', current, 'alerts_start', params)
      }, body)
    await panel.waitForFunction(async () => (await localPanel.call('state')).visible)
    assert.ok(!('alerts' in (await state())))
    await assert.rejects(forged({}), /本机提醒请求无效/)
    await click('启用本机提醒')
    await click('打开本机提醒')
    await visible('未连接到可用对话。')
    assert.ok(await startButton.isDisabled())
    await signal(true, true)
    await visible('本次提醒已关闭。')
    const initial = await state()
    assert.deepEqual(initial.alerts, { ready: true, watching: false, ended: false, pending: false })
    assert.deepEqual(Object.keys(initial.hint).sort(), [
      'dark',
      'project',
      'revision',
      'session',
      'user',
    ])
    assert.ok(!JSON.stringify(initial).includes('SYNTHETIC_PRIVATE'))
    await assert.rejects(forged({ text: 'SYNTHETIC_PRIVATE' }), /本机提醒请求无效/)
    const approval = await inspectDialog('开启本次提醒')
    assert.equal(approval.message, '为当前对话开启本机提醒？')
    assert.equal(approval.defaultId, 0)
    assert.equal(approval.cancelId, 0)
    assert.ok(
      ![project, origin, 'tester', 'SYNTHETIC_PRIVATE'].some((s) =>
        JSON.stringify(approval).includes(s),
      ),
    )
    await visible('已取消开启。')
    await click('开启本次提醒')
    await visible('观察中，暂无新标记。')
    await signal(true, true)
    await signal(true, undefined)
    await signal(true, true)
    assert.equal((await state()).alerts.pending, false)
    await signal(true, false)
    await signal(true, true)
    await visible('有待办')
    await click('清除本机标记')
    await unavailable()
    await signal(true, true)
    assert.equal((await state()).alerts.pending, false)
    await signal(false, false)
    await visible('执行已结束')
    await click('本机插件')
    await badge.click()
    await visible('执行已结束')
    assert.equal(await panel.getByRole('button', { name: '关闭本机提醒' }).count(), 1)
    await signal(true, false)
    await signal(true, true)
    await visible('有待办')
    await visible('执行已结束')
    await shot('tools-alerts')
    assert.equal((await state()).tray, false)
    await signal(undefined, true)
    await visible('未连接到可用对话。')
    await unavailable()
    await signal(true, false)
    await visible('本次提醒已关闭。')
    await click('开启本次提醒')
    await visible('观察中，暂无新标记。')
    await signal(false, false, 'two')
    await unavailable()
    assert.equal((await state()).alerts.watching, false)
    await signal(true, false)
    await click('查找本机工具')
    await click('新开 本机提醒')
    await click('开启本次提醒')
    await visible('观察中，暂无新标记。')
    await click('停止本次提醒')
    await visible('本次提醒已关闭。')
    await click('收起本机工具')
    await panel.waitForFunction(async () => !(await localPanel.call('state')).visible)
    await assert.rejects(forged({}), /本机提醒请求无效/)
    await chat.getByText('Local').click()
    await click('开启本次提醒')
    await visible('观察中，暂无新标记。')
    await click('收起本机工具')
    await panel.waitForFunction(async () => !(await localPanel.call('state')).visible)
    // Only an arriving sample can change the marker while tools are folded.
    assert.equal((await state()).alerts.ended, false)
    await signal(false, false)
    assert.equal((await state()).alerts.ended, true)
    await chat.getByText('Local').click()
    await visible('执行已结束')
    await click('本机插件')
    await click('停用本机提醒')
    await unavailable()
    assert.ok(!('alerts' in (await state())))
    await assert.rejects(forged({}), /本机提醒请求无效/)
    await click('启用本机提醒')
    await click('打开本机提醒')
    await visible('本次提醒已关闭。')
    await click('开启本次提醒')
    await visible('观察中，暂无新标记。')
    await chat.evaluate(() => window.vibeonePanel.clear())
    await panel.waitForFunction(async () => !(await localPanel.call('state')).hint)
    assert.ok(!('alerts' in (await state())))
    await signal(false, false)
    await chat.getByText('Local').click()
    assert.deepEqual((await state()).alerts, {
      ready: true,
      watching: false,
      ended: false,
      pending: false,
    })
    await click('停用本机提醒')
  }
  await click('添加工作目录')
  await panel.getByRole('option', { name: '1 · 工程 one' }).waitFor({ state: 'attached' })
  const outer = panel.getByRole('separator', { name: '调整工具宽度' })
  const waitForWidth = (width) =>
    panel.waitForFunction(
      async (value) => (await localPanel.call('state')).preferences.width === value,
      width,
    )
  await outer.press('ArrowLeft')
  await waitForWidth(572)
  await outer.press('ArrowRight')
  await waitForWidth(540)
  await click('展开本机工具')
  await panel.getByRole('button', { name: '还原工具宽度' }).waitFor()
  await panel.keyboard.press('Escape')
  await panel.getByRole('button', { name: '展开本机工具' }).waitFor()
  await outer.press('End')
  await waitForWidth(2600)
  await panel.evaluate(async () =>
    localPanel.call('width', (await localPanel.call('state')).epoch, 540, true),
  )
  await outer.press('Home')
  await panel.waitForFunction(async () => !(await localPanel.call('state')).visible)
  await chat.keyboard.press(process.platform === 'darwin' ? 'Meta+Backslash' : 'Control+Backslash')
  await panel.waitForFunction(async () => (await localPanel.call('state')).visible)
  await panel.mouse.move(2, 80)
  await panel.mouse.down()
  await panel.mouse.move(402, 80)
  await panel.mouse.up()
  await panel.waitForFunction(async () => !(await localPanel.call('state')).visible)
  await chat.getByText('Local').click()
  await waitForWidth(540)
  await click('目录自检')
  await visible('本机工具可用，目录身份一致')
  await panel.getByLabel('筛选本机插件').fill('desktop.terminal')
  assert.equal(await panel.locator('.plugin').count(), 1)
  await panel.getByLabel('筛选本机插件').fill('')
  await panel.getByText('本机偏好设置', { exact: true }).click()
  async function inspectDialog(label) {
    const inspection = await app.evaluateHandle(({ dialog }) => {
      const previous = dialog.showMessageBox
      const answer = Promise.withResolvers()
      dialog.showMessageBox = async (_win, info) => {
        dialog.showMessageBox = previous
        answer.resolve(info)
        return { response: 0 }
      }
      return { result: answer.promise }
    })
    try {
      await click(label)
      return await Promise.race([
        inspection.evaluate((value) => value.result),
        wait(4500).then(() => {
          throw Error('Desktop dialog did not open')
        }),
      ])
    } finally {
      await inspection.dispose()
    }
  }
  const report = await inspectDialog('查看桌面诊断')
  assert.equal(report.message, '桌面诊断')
  assert.match(report.detail, /可用插件 12 · 终端 0 · 网页 0/)
  assert.ok(
    ![project, origin, 'tester', '工程 one'].some((s) => JSON.stringify(report).includes(s)),
  )
  const tray = await inspectDialog('启用收起')
  assert.match(tray.message, /关闭窗口时收起/)
  assert.match(tray.detail, /独立 Host 继续运行/)
  assert.equal(tray.defaultId, 0)
  assert.equal(tray.cancelId, 0)
  assert.equal(await panel.evaluate(async () => (await localPanel.call('state')).tray), false)
  assert.notEqual(await chat.evaluate(() => globalThis.Notification?.permission), 'granted')
  await panel.getByLabel('终端字号').fill('14')
  await panel.getByLabel('强调色').selectOption('teal')
  await click('保存偏好')
  await visible('已保存偏好')
  await shot('tools-preferences')
  await panel.getByText('本机偏好设置', { exact: true }).click()
  await assert.rejects(
    panel.evaluate(async () => {
      const { epoch, roots } = await localPanel.call('state')
      await localPanel.call('check', epoch, null, roots[1].id)
    }),
    /请选择本机工作目录/,
  )
  assert.deepEqual((await panel.locator('.plugin b').allTextContents()).slice(0, 4), [
    '文件浏览',
    '源码编辑',
    '变更审阅',
    '交互终端',
  ])
  await panel.locator('.plugin summary').first().click()
  await visible('workspace.read')
  await panel.locator('.plugin summary').first().click()
  for (const appName of ['文件浏览', '变更审阅', '交互终端', '网页预览'])
    await click('启用' + appName)
  await assert.rejects(
    panel.evaluate(async () => {
      const { epoch, current } = await localPanel.call('state')
      await localPanel.call('desktop', epoch, 'terminal', current, 'terminal_open', {})
    }),
    /请点击本机工具区/,
  )
  await shot('tools-manager')
  await click('启用本机任务记录')
  await click('启用图片预览')
  await click('启用文件操作')
  {
    const guide = join(project, 'rollout.md')
    const diagram = join(project, 'route.svg')
    const doc = join(project, 'note.html')
    writeFileSync(
      guide,
      [
        '# 灰度发布清单',
        '先向试用项目开放，观察请求延迟和任务积压。',
        '',
        '## 验证顺序',
        '| 阶段 | 负责人 | 进度 |',
        '|---|---|---|',
        '|数据备份|容器运维|已验证|',
        '|小流量验证|项目管家|待确认|',
        '',
        '## 查看本次变化',
        '~~~sh',
        'git diff --stat',
        '~~~',
        '另见 [路由示意图](route.svg) 与 [说明](note.html)。',
      ].join('\n'),
    )
    writeFileSync(
      diagram,
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="74"><circle cx="60" cy="36" r="28" fill="#3366ff"/></svg>',
    )
    writeFileSync(
      doc,
      '<style>p{opacity:0}</style><h1>Release guide</h1><form>hidden</form><img src="https://example.invalid/never" alt="local"><script>throw Error("unreachable")</script><a href="https://example.invalid/">external</a>',
    )
    await click('启用文档阅读')
    await click('打开搜索')
    const field = panel.getByLabel('搜索工作目录')
    await field.fill('rollout.md')
    await field.press('Enter')
    await click('阅读文档 rollout.md')
    const article = panel.getByLabel('排版内容')
    const path = panel.getByLabel('文档相对路径')
    await article.getByRole('heading', { name: '灰度发布清单' }).waitFor()
    assert.equal(await article.locator('tbody tr').count(), 2)
    await shot('tools-doc')
    await click('切换本机外观')
    await panel.locator('html.dark').waitFor()
    const setWidth = (pixels) =>
      panel.evaluate(
        async (value) =>
          localPanel.call('width', (await localPanel.call('state')).epoch, value, true),
        pixels,
      )
    await setWidth(390)
    await panel.waitForFunction(() => innerWidth === 390)
    await article.waitFor()
    assert.ok(
      await panel.locator('.local-reader').evaluate((el) => el.scrollWidth === el.clientWidth),
    )
    await shot('tools-doc-narrow')
    await setWidth(540)
    await panel.waitForFunction(() => innerWidth === 540)
    await click('切换本机外观')
    await panel.locator('html.dark').waitFor({ state: 'detached' })
    await click('选中代码')
    assert.equal(await panel.evaluate(() => getSelection().toString().trim()), 'git diff --stat')
    await click('源码')
    assert.match(await panel.getByLabel('文档源码').textContent(), /# 灰度发布清单/)
    await click('阅读')
    await article.getByRole('button', { name: /路由示意图/ }).click()
    await panel.waitForFunction(() => document.querySelector('.doc-art img')?.naturalWidth === 120)
    await panel.waitForFunction(() => document.activeElement?.textContent.trim() === '阅读')
    await panel.getByLabel('画布背景').selectOption('深色')
    await click('重播')
    await panel.waitForFunction(() => document.querySelector('.doc-art img')?.naturalWidth === 120)
    await shot('tools-diagram')
    await click('返回')
    await article.getByRole('button', { name: /说明/ }).click()
    await article.getByRole('heading', { name: 'Release guide' }).waitFor()
    assert.equal(await article.locator('a,script,form,iframe,style,img').count(), 0)
    assert.doesNotMatch(await article.textContent(), /hidden|unreachable|never/)
    await path.fill('missing.md')
    await path.press('Enter')
    await panel.locator('.local-reader [role=alert]').waitFor()
    writeFileSync(doc, '')
    await path.fill('note.html')
    await path.press('Enter')
    await visible('文档为空。')
    writeFileSync(diagram, '<svg><script>ignored</script></svg>')
    await path.fill('route.svg')
    await path.press('Enter')
    await panel.getByLabel('文档源码').waitFor()
    assert.equal(await panel.locator('.local-reader img').count(), 0)
    assert.ok(await panel.getByRole('button', { name: '阅读', exact: true }).isDisabled())
    await path.fill('rollout.md')
    await path.press('Enter')
    await article.waitFor()
    await click('本机插件')
    await click('停用文档阅读')
    await path.waitFor({ state: 'detached' })
    assert.equal(await panel.getByRole('button', { name: '打开文档', exact: true }).count(), 0)
    await click('关闭搜索')
    for (const f of [guide, diagram, doc]) rmSync(f)
  }
  await click('查找本机工具')
  const pickerSearch = panel.getByLabel('查找工具或标签')
  await pickerSearch.fill('操作')
  await pickerSearch.press('ArrowDown')
  await panel.keyboard.press('Enter')
  await panel.getByLabel('操作文件路径').fill('notes.txt')
  await panel.getByLabel('新文件内容').fill('new notes')
  await click('新建文件')
  await visible('已新建 notes.txt')
  assert.equal(readFileSync(join(project, 'notes.txt'), 'utf8'), 'new notes')
  await click('已有文件')
  await click('预览文件')
  await visible('new notes')
  await panel.getByLabel('外部编辑器').selectOption('code')
  assert.ok(await panel.getByRole('button', { name: '外部打开' }).isEnabled())
  await click('移至恢复区')
  await visible('已移至本机恢复区')
  assert.ok(!existsSync(join(project, 'notes.txt')))
  await shot('tools-recovery')
  await click('恢复 notes.txt')
  await visible('已恢复 notes.txt')
  assert.equal(readFileSync(join(project, 'notes.txt'), 'utf8'), 'new notes')
  await click('关闭操作')
  await click('启用快照对比')
  await click('启用源码编辑')
  await click('打开编辑')
  await panel.getByLabel('相对文件路径').fill('manual.txt')
  await click('读取文件')
  const editor = panel.getByLabel('文件内容', { exact: true })
  const manual = join(project, 'manual.txt')
  const editPreview = panel.getByRole('region', { name: '保存前差异' })
  const previewButton = panel.getByRole('button', { name: '预览差异', exact: true })
  await editor.waitFor()
  assert.equal(await previewButton.count(), 0)
  await editor.fill('new file')
  await previewButton.click()
  await editPreview.getByText('待保存 · 8 B · 末尾无换行').waitFor()
  assert.deepEqual(await editPreview.locator('pre').allTextContents(), ['new file␍\n', 'new file'])
  await click('继续编辑')
  await editor.fill('a'.repeat(40001))
  await previewButton.click()
  await editPreview.locator('pre').last().waitFor()
  assert.equal(await editPreview.locator('.pierre-diff').count(), 0)
  await click('继续编辑')
  await editor.fill('文'.repeat(87382))
  await visible('内容超过 256 KiB。')
  assert.ok(await previewButton.isDisabled())
  assert.ok(await panel.getByRole('button', { name: '保存文件' }).isDisabled())
  await editor.fill('new file\nnext line\n')
  await editor.evaluate((input) => input.setSelectionRange(5, 8))
  await previewButton.press('Enter')
  await editPreview.locator('.pierre-diff').waitFor()
  await panel.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === '保存前差异',
  )
  assert.equal(readFileSync(manual, 'utf8'), 'new file\r\n')
  await shot('tools-editor-preview')
  await click('切换本机外观')
  await panel.locator('.dark .editor-review .pierre-diff').waitFor()
  assert.ok(await editPreview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await shot('tools-editor-preview-dark')
  await click('切换本机外观')
  await click('查看完整文本')
  assert.deepEqual(await editPreview.locator('pre').allTextContents(), [
    'new file␍\n',
    'new file␍\nnext line␍\n',
  ])
  await click('继续编辑')
  await panel.waitForFunction(
    () => document.activeElement === document.querySelector('.source-editor textarea'),
  )
  assert.deepEqual(await editor.evaluate((el) => [el.selectionStart, el.selectionEnd]), [5, 8])
  await previewButton.click()
  await click('保存文件')
  await panel.getByText(/已保存 · /).waitFor()
  assert.equal(readFileSync(manual, 'utf8'), 'new file\r\nnext line\r\n')
  assert.equal(await editPreview.count(), 0)
  await editor.fill('shared draft')
  await previewButton.click()
  writeFileSync(manual, 'outside')
  await click('保存文件')
  await panel.getByText(/文件已更改/).waitFor()
  await editPreview.waitFor()
  await click('继续编辑')
  assert.equal(await editor.inputValue(), 'shared draft')
  assert.equal(readFileSync(manual, 'utf8'), 'outside')
  await click('取消编辑')
  await click('放弃草稿并重新读取')
  await panel.waitForFunction(
    () => document.querySelector('.source-editor textarea').value === 'outside',
  )
  await editor.fill('confirmed content')
  await previewButton.click()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 })
  })
  await click('保存文件')
  await panel.getByText(/已取消保存/).waitFor()
  await editPreview.waitFor()
  await click('继续编辑')
  assert.equal(await editor.inputValue(), 'confirmed content')
  assert.equal(readFileSync(manual, 'utf8'), 'outside')
  // Some macOS runs update isVisible() without delivering a hide event.
  // Keep the native window hidden until the real save handler has rejected
  // the stale confirmation. Restore it only after observing that rejection.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (win) => {
      win.hide()
      return { response: 1 }
    }
  })
  await click('保存文件')
  const expired = panel.getByText(/请返回原会话并重新确认/)
  await expired.waitFor({ state: 'attached' })
  assert.ok(
    await app.evaluate(({ BaseWindow }) => {
      const windows = BaseWindow.getAllWindows()
      if (windows.length !== 1 || windows[0].isVisible()) return false
      windows[0].show()
      return windows[0].isVisible()
    }),
  )
  await expired.waitFor()
  assert.equal(await editor.inputValue(), 'confirmed content')
  assert.equal(readFileSync(manual, 'utf8'), 'outside')
  // Independently verify that hiding and restoring the tools during the
  // prompt invalidates the approval even with a visible window on return.
  const stale = await app.evaluateHandle(({ dialog }) => {
    const opened = Promise.withResolvers(),
      answer = Promise.withResolvers()
    dialog.showMessageBox = async () => {
      opened.resolve()
      return answer.promise
    }
    return { opened: opened.promise, resolve: answer.resolve }
  })
  try {
    await click('保存文件')
    await Promise.race([
      stale.evaluate((dialog) => dialog.opened),
      wait(4500).then(() => {
        throw Error('Editor did not ask for confirmation')
      }),
    ])
    assert.equal(await expired.count(), 0)
    assert.deepEqual(
      await panel.evaluate(async () => {
        const visible = []
        for (let i = 0; i < 2; i++) {
          await localPanel.call('toggle')
          visible.push((await localPanel.call('state')).visible)
        }
        return visible
      }),
      [false, true],
    )
    await stale.evaluate((dialog) => dialog.resolve({ response: 1 }))
  } finally {
    await stale.dispose()
  }
  await expired.waitFor()
  assert.equal(await editor.inputValue(), 'confirmed content')
  assert.equal(readFileSync(manual, 'utf8'), 'outside')
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
  })
  await click('保存文件')
  await panel.getByText(/已保存 · /).waitFor()
  assert.equal(readFileSync(manual, 'utf8'), 'confirmed content')
  await shot('tools-editor')
  await click('关闭编辑')
  await click('打开搜索')
  await panel.getByLabel('搜索工作目录').fill('sample.png')
  await panel.getByLabel('搜索工作目录').press('Enter')
  await click('预览图片 sample.png')
  await panel.waitForFunction(
    () => document.querySelector('.raster-preview img')?.naturalWidth === 180,
  )
  await click('放大预览')
  await visible('125%')
  await shot('tools-image')
  await click('适应窗口')
  await click('关闭图片')
  await panel.getByLabel('搜索工作目录').fill('readme')
  await panel.getByLabel('搜索工作目录').press('Enter')
  await click('README.md')
  await visible('文件结束')
  await click('操作 README.md')
  await panel.getByLabel('文件操作预览').waitFor()
  assert.equal(await panel.getByLabel('文件操作预览').textContent(), 'working change\n')
  await click('关闭操作')
  await click('记录 README.md')
  await panel.getByLabel('本机记录范围').waitFor()
  assert.equal(await panel.getByLabel('本机记录范围').inputValue(), 'README.md')
  await click('关闭本机任务')
  await click('工作区')
  await click('保存为文本产物')
  await visible('已保存文本产物：README.md')
  await click('打开产物')
  await panel.locator('summary').click()
  await visible('working change')
  writeFileSync(file, 'after copy\n')
  await click('与当前文件对比')
  await panel.locator('.snapshot-compare .pierre-diff').waitFor()
  await shot('tools-compare')
  await click('还原快照')
  await visible('已还原，原来的内容已保存为新快照。')
  assert.equal(readFileSync(file, 'utf8'), 'working change\n')
  assert.equal(git('show', ':README.md').toString(), 'index change\n')
  assert.equal(await panel.locator('.snapshot-compare .path-line').count(), 2)
  await click('关闭对比')
  await click('打开本机任务')
  await panel.getByLabel('本机任务名称').fill('更新说明')
  await click('开始记录')
  await panel.getByRole('button', { name: '结束记录' }).waitFor()
  writeFileSync(manual, 'changed during local work')
  const taskFile = join(project, 'extra.txt')
  writeFileSync(taskFile, 'created during local work')
  await click('结束记录')
  await visible('2 项变化')
  await shot('tools-task-report')
  await click('查看任务差异 manual.txt')
  await panel.locator('.local-tasks .pierre-diff').waitFor()
  await shot('tools-task-file')
  await click('还原任务前内容')
  await visible('已保留副本并还原。')
  assert.equal(readFileSync(manual, 'utf8'), 'confirmed content')
  assert.ok(existsSync(taskFile))
  await click('返回任务差异')
  await click('查看任务差异 extra.txt')
  await click('移至恢复区')
  await visible('已移至本机恢复区。')
  assert.ok(!existsSync(taskFile))
  await click('返回任务差异')
  await click('返回任务列表')
  await click('移除任务记录 更新说明')
  await visible('本机任务记录已移除。')
  await click('关闭本机任务')
  await click('打开变更')
  await visible('工作树')
  await panel.locator('.pierre-diff').first().waitFor()
  await shot('tools-git')
  await click('暂存区')
  await visible('已暂存')
  await click('打开提交记录')
  await visible('sample baseline')
  await panel.locator('.tabs span').last().locator('button').first().press('ArrowLeft')
  await visible('工作树')
  await panel.locator('.tabs button[aria-pressed=true]').press('End')
  await visible('sample baseline')
  await click('打开终端')
  await panel.locator('.xterm-helper-textarea').waitFor({ state: 'attached' })
  await wait(450)
  await panel.keyboard.type('printf "native-%s\\n" OK')
  await panel.keyboard.press('Enter')
  await panel.waitForFunction(() =>
    document.querySelector('.xterm-rows')?.textContent.includes('native-OK'),
  )
  await shot('tools-terminal')
  assert.equal(
    await panel.locator('.xterm-rows').evaluate((el) => getComputedStyle(el).fontSize),
    '14px',
  )
  await click('本机插件')
  await panel.getByText('本机偏好设置', { exact: true }).click()
  await click('恢复默认')
  await click('保存偏好')
  await visible('已保存偏好')
  await panel.locator('.tabs span').last().locator('button').first().click()
  assert.ok((await panel.locator('.xterm-rows').textContent()).includes('native-OK'))
  await click('并排显示')
  const grip = panel.getByRole('separator', { name: '调整分栏比例' })
  assert.equal(await panel.locator('.pane:visible').count(), 2)
  assert.equal(await grip.getAttribute('aria-orientation'), 'horizontal')
  await visible('sample baseline')
  await grip.press('ArrowDown')
  await panel.locator('.split-grip[aria-valuenow="55"]').waitFor()
  await grip.dblclick()
  await panel.locator('.split-grip[aria-valuenow="50"]').waitFor()
  await shot('tools-split')
  await click('变更')
  await visible('工作树')
  assert.ok(await panel.locator('.pane.secondary .xterm-rows').isVisible())
  await panel.locator('.tabs .pinned button:first-child').click()
  assert.ok(await panel.locator('.pane:not(.secondary) .xterm-rows').isVisible())
  await panel.evaluate(async () =>
    localPanel.call('width', (await localPanel.call('state')).epoch, 850),
  )
  if (await panel.evaluate(() => innerWidth >= 740)) {
    await panel.locator('.split-grip[aria-orientation="vertical"]').waitFor()
    await shot('tools-split-wide')
  }
  await panel.evaluate(async () =>
    localPanel.call('width', (await localPanel.call('state')).epoch, 540),
  )
  await click('恢复单栏')
  assert.equal(await panel.locator('.pane:visible').count(), 1)
  assert.ok((await panel.locator('.xterm-rows').textContent()).includes('native-OK'))
  await click('查找本机工具')
  await pickerSearch.fill('终端')
  await pickerSearch.press('ArrowDown')
  await panel.keyboard.press('Enter')
  await panel.locator('.xterm-rows').nth(1).waitFor({ state: 'attached' })
  assert.equal(
    await panel
      .locator('.xterm-rows')
      .nth(1)
      .evaluate((el) => getComputedStyle(el).fontSize),
    '12px',
  )
  await click('收起本机工具')
  await chat.getByText('Local').click()
  assert.equal(await panel.locator('.xterm-rows').count(), 2)
  await click('打开网页')
  await panel.getByLabel('预览网址').fill(site)
  await click('打开网址预览')
  await visible('加载完成')
  await panel.getByLabel('预览网址').press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  await pickerSearch.waitFor()
  await shot('tools-picker')
  await pickerSearch.press('Escape')
  await pickerSearch.waitFor({ state: 'detached' })
  const child = pages().find((p) => p.url() === site + '/')
  assert.ok(child)
  assert.deepEqual(
    await child.evaluate(() => [
      typeof window.localPanel,
      typeof window.vibeonePanel,
      typeof window.require,
    ]),
    ['undefined', 'undefined', 'undefined'],
  )
  await click('网页批注')
  const note = panel.getByLabel('批注内容')
  await note.fill('标题应当左对齐')
  await note.press('Enter')
  await visible('标题应当左对齐')
  await panel.getByLabel('预览网址').fill(site + '/another?example=not-in-notes')
  await click('打开网址预览')
  await panel
    .locator('.web-notes form')
    .getByText('第 2 页 · ' + site)
    .waitFor()
  assert.ok(!(await panel.locator('.web-notes').innerText()).includes('not-in-notes'))
  await click('网页批注')
  await click('网页批注')
  await visible('标题应当左对齐')
  await shot('tools-notes')
  await click('移除批注 1')
  await note.fill('临时意见')
  await click('添加批注')
  await click('关闭网页')
  await click('打开网页')
  await click('网页批注')
  assert.equal(await panel.locator('.web-notes article').count(), 0)
  await click('关闭网页')
  await click('本机插件')
  await click('停用交互终端')
  await panel.locator('.xterm-rows').first().waitFor({ state: 'detached' })
  await click('切换本机外观')
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(460, 680))
  await wait(200)
  assert.ok(await panel.evaluate(() => document.body.scrollWidth <= innerWidth))
  await shot('tools-narrow')
  // Synthetic project files only. Opening the App must not request a list, and
  // neither file choice grants chat a bridge or executes document markup.
  for (const source of ['.agents', '.claude']) {
    const dir = join(project, source, 'skills', 'review')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'SKILL.md'),
      '---\nname: review\ndescription: 检查可用性\n---\n<img src="invalid"> ' + source + '\n',
    )
  }
  const blocked = join(project, '.agents', 'skills', 'blocked')
  mkdirSync(blocked)
  writeFileSync(join(blocked, 'SKILL.md'), 'password = synthetic-only')
  await click('启用项目技能')
  await click('打开项目技能')
  const filter = panel.getByLabel('按技能名筛选')
  const raw = panel.getByLabel('技能原文')
  const entry = '查看 .agents/skills/review/SKILL.md'
  const list = await inspectDialog('列出项目技能')
  assert.equal(list.defaultId, 0)
  assert.equal(list.cancelId, 0)
  assert.match(list.detail, /工程 one/)
  await visible('已取消本机操作')
  assert.equal(await filter.count(), 0)
  await click('列出项目技能')
  await visible('可查看 3 项')
  assert.ok(await filter.evaluate((el) => el === document.activeElement))
  await filter.fill('nothing')
  await visible('未找到匹配的技能。')
  await filter.fill('REVIEW')
  await visible('可查看 2 项')
  await shot('tools-skills')
  const review = await inspectDialog(entry)
  assert.match(review.detail, /\.agents\/skills\/review\/SKILL\.md/)
  assert.equal(review.defaultId, 0)
  await visible('已取消本机操作')
  assert.equal(await panel.evaluate(() => document.activeElement.getAttribute('aria-label')), entry)
  assert.equal(await raw.count(), 0)
  await filter.press('ArrowDown')
  await panel.keyboard.press('Enter')
  await visible('检查可用性')
  assert.equal(await panel.locator('.project-skills img').count(), 0)
  assert.match(await raw.inputValue(), /<img src="invalid"> \.agents/)
  assert.ok(await raw.evaluate((el) => el.readOnly))
  await click('选中原文')
  assert.ok(
    await raw.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length),
  )
  assert.ok(await panel.evaluate(() => document.body.scrollWidth <= innerWidth))
  await shot('tools-skill-source')
  await raw.press('Escape')
  await raw.waitFor({ state: 'detached' })
  assert.equal(await panel.evaluate(() => document.activeElement.getAttribute('aria-label')), entry)
  assert.equal(await filter.inputValue(), 'REVIEW')
  await filter.fill('')
  await click('查看 .agents/skills/blocked/SKILL.md')
  await visible('文件已变更或不符合安全要求，请重新列出。')
  assert.ok(!(await panel.locator('.project-skills').innerText()).includes('synthetic-only'))
  await click('查看 .claude/skills/review/SKILL.md')
  assert.match(await raw.inputValue(), /\.claude/)
  await click('本机插件')
  await raw.waitFor({ state: 'detached' })
  await click('项目技能')
  await panel.getByRole('button', { name: '列出项目技能', exact: true }).waitFor()
  assert.equal(await filter.count(), 0)
  await click('本机插件')
  await click('停用项目技能')
  await panel
    .getByRole('button', { name: '打开项目技能', exact: true })
    .waitFor({ state: 'detached' })
  assert.equal(await panel.getByRole('button', { name: '关闭项目技能', exact: true }).count(), 0)
  const select = panel.getByLabel('工作目录', { exact: true })
  const first = await select.inputValue()
  await select.selectOption({ index: 2 })
  await panel.waitForFunction((id) => document.querySelector('select').value !== id, first)
  assert.equal(await panel.locator('html').getAttribute('class'), 'dark')
  await click('打开变更')
  await click('关联主仓库')
  await visible('⑂ review')
  await panel.locator('.pane:visible .pierre-diff').first().waitFor()
  await shot('tools-linked')
  await click('解除主仓库关联')
  await panel.getByRole('button', { name: '关联主仓库', exact: true }).waitFor()
  await click('移除目录')
  await select.locator('option').nth(2).waitFor({ state: 'detached' })
  assert.ok(existsSync(second))
  await select.selectOption(first)
  await panel.waitForFunction((id) => document.querySelector('select').value === id, first)
  await chat.evaluate(() =>
    window.vibeonePanel.context({ user: 'tester', project: 'VO', session: 'two' }),
  )
  await panel.waitForFunction(() => !document.querySelector('select').value)
  await chat.evaluate(() =>
    window.vibeonePanel.context({ user: 'tester', project: 'VO', session: 'one' }),
  )
  await panel.waitForFunction((id) => document.querySelector('select').value === id, first)
  assert.deepEqual(errors, [])
  console.log('Desktop tools verified', { packaged })
} catch (e) {
  if (panel) {
    console.error(
      (
        await panel
          .locator('body')
          .innerText({ timeout: 1000 })
          .catch(() => '')
      ).slice(-540),
      errors,
    )
    await shot('tools-error').catch(() => {})
  }
  throw e
} finally {
  await app?.close().catch(() => {})
  for (const s of [server, preview]) {
    s.closeAllConnections()
    s.close()
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
