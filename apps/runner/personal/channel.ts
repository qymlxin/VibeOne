import { engineAvailable } from '../chat/doctor.ts'
import { connect, type Engine } from '../chat/host.ts'
import { serve } from '../chat/node.ts'
import { enginesFor, type PersonalSettings } from '../chat/settings.ts'
import { LaunchError, personalSettings } from './config.ts'

type Reason = LaunchError['reason']
type Reply = { type: 'ready' | 'stopped' } | { type: 'error'; reason: Reason }

export interface Parent {
  on(event: 'message', handle: (message: { data: unknown }) => void): unknown
  on(event: 'close', handle: () => void): unknown
  postMessage(message: Reply): void
}

type Runtime = {
  available: (engine: Engine) => Promise<boolean>
  run: (config: PersonalSettings, signal: AbortSignal, ready: () => void) => Promise<void>
}
const runtime: Runtime = {
  available: engineAvailable,
  run(config, signal, ready) {
    const host = connect(config, signal)
    return serve(
      config,
      {
        ...host,
        async poll(control) {
          const job = await host.poll(control)
          // SDK availability alone does not confirm the Host accepted the grant.
          control.throwIfAborted()
          ready()
          return job
        },
      },
      signal,
    )
  },
}

function stopMessage(value: unknown) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    'type' in value &&
    value.type === 'stop'
  )
}

// One grant per child. A switch always creates a new process. The only messages
// sent back to Electron are fixed status values, including on import failures.
export function supervise(
  port: Parent,
  home: string | undefined,
  lifetime: AbortSignal,
  worker = runtime,
) {
  return new Promise<number>((resolve) => {
    const control = new AbortController()
    const { signal } = control
    let started = false,
      finished = false,
      connected = true
    let failure: Reason | undefined

    function send(reply: Reply) {
      if (!connected) return
      try {
        port.postMessage(reply)
      } catch {
        connected = false
      }
    }

    function finish() {
      if (finished) return
      finished = true
      lifetime.removeEventListener('abort', stop)
      control.abort()
      send(failure ? { type: 'error', reason: failure } : { type: 'stopped' })
      resolve(failure || !connected ? 1 : 0)
    }
    function stop() {
      control.abort()
      if (!started) finish()
    }
    async function start(raw: unknown) {
      try {
        const config = personalSettings(raw, home)
        for (const engine of enginesFor(config)) {
          if (signal.aborted) return
          if (!(await worker.available(engine))) throw new LaunchError('sdk')
        }
        if (signal.aborted) return
        let pending = true
        await worker.run(config, signal, () => {
          if (!pending || signal.aborted || !connected) return
          pending = false
          send({ type: 'ready' })
          if (!connected) control.abort()
        })
        if (!signal.aborted) failure = 'offline'
      } catch (error) {
        if (!signal.aborted) failure = error instanceof LaunchError ? error.reason : 'offline'
      } finally {
        finish()
      }
    }

    port.on('close', () => {
      connected = false
      stop()
    })
    port.on('message', (message) => {
      if (signal.aborted || finished) return
      if (stopMessage(message?.data)) return stop()
      if (started) {
        failure = 'invalid'
        stop()
        return
      }
      started = true
      void start(message?.data)
    })
    lifetime.addEventListener('abort', stop, { once: true })
    if (lifetime.aborted) stop()
  })
}
