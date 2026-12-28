import { spawn } from 'node:child_process'

const uuid = (value) =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
const invalid = '终端请求无效'
const closed = '终端已关闭，请重新打开'
const unavailable = '无法启动本机终端，请检查目录权限后重试'
const lineLimit = 18 * 1024

function size(type, { cols, rows }) {
  if (
    !Number.isInteger(cols) ||
    cols < 1 ||
    cols > 1000 ||
    !Number.isInteger(rows) ||
    rows < 1 ||
    rows > 500
  )
    throw Error(invalid)
  return { type, cols, rows }
}

// The caller grants the root on every invocation. No path, shell, command line,
// inherited variables or IPC event names come from the terminal renderer.
export function terminalTools({ binary, emit }) {
  const tabs = new Map()
  const children = new Set()

  function open(args, root) {
    const { id, cwd, events } = args
    const channel = events?.id
    if (
      !uuid(channel) ||
      !uuid(cwd) ||
      cwd !== root.id ||
      Object.keys(events).length !== 1 ||
      tabs.has(id) ||
      [...tabs.values()].some((tab) => tab.channel === channel)
    )
      throw Error(invalid)
    if (children.size >= 8) throw Error('最多同时运行 8 个终端')
    const first = size('open', args)
    const child = spawn(binary, ['terminal', root.path, root.dev, root.ino], {
      cwd: '/',
      env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const ready = Promise.withResolvers()
    const stopped = Promise.withResolvers()
    let started = false
    let closing = false
    let killTimer
    let timer
    let carry = ''
    let used = 0
    const output = new Uint8Array(16 * 1024)
    const tab = { root: { ...root }, channel, stop, send }
    tabs.set(id, tab)
    children.add(tab)
    const opening = setTimeout(() => stop(unavailable), 5000)

    function stop(reason = closed, exitCode) {
      if (closing) return stopped.promise
      closing = true
      tabs.delete(id)
      clearTimeout(opening)
      clearTimeout(timer)
      if (!started) ready.reject(Error(reason))
      if (!child.stdin.destroyed) child.stdin.end('{"type":"close"}\n')
      // The Rust helper normally reaps its shell on close or EOF. A stuck
      // helper must not prevent desktop teardown.
      killTimer = setTimeout(() => child.kill('SIGKILL'), 1500)
      if (started && exitCode !== undefined) {
        try {
          emit(channel, { type: 'exit', code: exitCode })
        } catch {
          // The renderer may have already gone away.
        }
      }
      return stopped.promise
    }

    function failed() {
      return stop(unavailable, 1)
    }

    function send(request) {
      if (closing || child.stdin.destroyed) throw Error(closed)
      const line = JSON.stringify(request) + '\n'
      if (child.stdin.writableLength + Buffer.byteLength(line) > 128 * 1024)
        throw Error('终端输入过快，请稍后重试')
      return new Promise((resolve, reject) => {
        child.stdin.write(line, (err) => {
          if (err) {
            failed()
            reject(Error(closed))
          } else resolve()
        })
      })
    }

    function flush() {
      clearTimeout(timer)
      timer = undefined
      if (closing || !used) return
      const data = output.slice(0, used)
      used = 0
      try {
        emit(channel, { type: 'data', data })
      } catch {
        failed()
      }
    }

    function frame(message) {
      if (!started) {
        if (message.type !== 'ready' || !['sh', 'bash', 'zsh'].includes(message.name))
          return failed()
        started = true
        clearTimeout(opening)
        ready.resolve(message.name)
      } else if (message.type === 'exit' && Number.isInteger(message.code)) {
        flush()
        stop(closed, message.code)
      } else if (message.type === 'data') {
        const { data } = message
        if (
          !Array.isArray(data) ||
          !data.length ||
          data.length > 4096 ||
          data.some((b) => !Number.isInteger(b) || b < 0 || b > 255)
        )
          return failed()
        // Batch short PTY writes for xterm, keeping raw bytes intact across
        // ANSI sequences and split UTF-8 code points.
        if (used + data.length > output.length) flush()
        output.set(data, used)
        used += data.length
        timer ??= setTimeout(flush, 12)
      } else failed()
    }

    child.on('error', failed)
    child.stdin.on('error', failed)
    child.stdout.on('error', failed)
    child.once('close', () => {
      if (!closing) failed()
      clearTimeout(killTimer)
      children.delete(tab)
      stopped.resolve()
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (closing) return
      const lines = (carry + chunk).split('\n')
      carry = lines.pop()
      if (carry.length > lineLimit) return failed()
      for (const line of lines) {
        if (closing) break
        if (line.length > lineLimit) return failed()
        try {
          frame(JSON.parse(line))
        } catch {
          failed()
        }
      }
    })
    void send(first).catch(failed)
    return ready.promise
  }

  async function invoke(command, args, root) {
    if (!uuid(args?.id) || !root) throw Error(invalid)
    if (command === 'terminal_open') return open(args, root)
    const tab = tabs.get(args.id)
    if (!tab && command === 'terminal_close') return
    if (!tab || ['id', 'path', 'dev', 'ino'].some((key) => tab.root[key] !== root[key]))
      throw Error(closed)
    switch (command) {
      case 'terminal_close':
        return tab.stop()
      case 'terminal_resize':
        return tab.send(size('resize', args))
      case 'terminal_write': {
        const { data } = args
        if (
          typeof data !== 'string' ||
          data.length > 16384 ||
          !data.isWellFormed() ||
          Buffer.byteLength(data) > 16384
        )
          throw Error(invalid)
        return tab.send({ type: 'input', data })
      }
      default:
        throw Error(invalid)
    }
  }

  async function close() {
    await Promise.all([...children].map((tab) => tab.stop()))
  }
  return { invoke, close, count: () => tabs.size }
}
