const revision = (value) =>
  typeof value === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:\.\d{1,6})?$/.test(value) ? value : '—'
const count = (value) => (Number.isSafeInteger(value) && value >= 0 && value <= 999 ? value : '—')
export const hostNotice = (managed) =>
  managed === true ? '退出桌面后，本次启动的本机 Host 将停止。' : '退出桌面后，独立 Host 继续运行。'
export function windowStatus(win) {
  return 'VibeOne · 窗口已' + (win.isVisible() && !win.isMinimized() ? '打开' : '收起')
}

// Use only these typed values. Never interpolate a Host hint, file, exception,
// command line, network status, conversation or renderer-provided text.
export function diagnostics(win, { version, runtime, apps, terminals, websites, managed }) {
  return {
    type: 'info',
    title: 'VibeOne',
    message: '桌面诊断',
    detail: [
      'VibeOne ' + revision(version) + ' · Electron ' + revision(runtime),
      windowStatus(win),
      '可用插件 ' + count(apps) + ' · 终端 ' + count(terminals) + ' · 网页 ' + count(websites),
      hostNotice(managed),
    ].join('\n'),
    buttons: ['知道了'],
    noLink: true,
    defaultId: 0,
    cancelId: 0,
  }
}
