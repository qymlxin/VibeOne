import test from 'node:test'
import assert from 'node:assert/strict'
import { diagnostics } from '../tools/diagnostics.mjs'

test('local diagnostics accept only numeric versions, simple counts and window visibility', () => {
  const win = { isVisible: () => true, isMinimized: () => false }
  const sample = {
    version: '0.1.0',
    runtime: '45.8.2',
    apps: 9,
    terminals: 2,
    websites: 0,
    origin: 'https://fixture.invalid',
    user: 'tester',
    root: '/fixture/private',
    secret: 'sensitive',
  }
  const info = diagnostics(win, sample)
  assert.deepEqual(info.detail.split('\n'), [
    'VibeOne 0.1.0 · Electron 45.8.2',
    'VibeOne · 窗口已打开',
    '可用插件 9 · 终端 2 · 网页 0',
    '退出桌面后，独立 Host 继续运行。',
  ])
  assert.deepEqual(info.buttons, ['知道了'])
  assert.match(diagnostics(win, { ...sample, managed: true }).detail, /本机 Host 将停止/)
  assert.match(diagnostics(win, { ...sample, managed: 'true' }).detail, /独立 Host 继续运行/)
  assert.doesNotMatch(JSON.stringify(info), /fixture|tester|sensitive/)
  win.isMinimized = () => true
  const bad = diagnostics(win, {
    ...sample,
    version: '0.1.0\nsensitive',
    runtime: { toString: () => 'sensitive' },
    terminals: -1,
    websites: Number.POSITIVE_INFINITY,
    apps: '/fixture/file',
  })
  assert.doesNotMatch(JSON.stringify(bad), /sensitive|fixture|-1|Infinity/)
  assert.match(bad.detail, /窗口已收起/)
  assert.match(bad.detail, /可用插件 — · 终端 — · 网页 —/)
})
