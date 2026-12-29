import {
  AppRuntime,
  type AppContext,
  type AppDefinition,
} from '../../../packages/plugin-sdk/src/app.ts'
import type { Host, Project } from './host.ts'
import { bytes } from './host.ts'
import { hasHidden } from './visible-text.ts'

// Bundled panels can only use the collection selected by the trusted client.
// Never add these services to downloaded catalog Apps or forward an arbitrary command.
export function mountProjectApp(
  host: Pick<Host, 'resource' | 'command'>,
  project: Project,
  collection: string,
  app: AppDefinition,
  start: (text: string) => void,
) {
  const runtime = new AppRuntime()
  const controller = new AbortController()
  const { signal } = controller
  const id = 'dev.vibeone.' + collection
  const writable = project.role !== 'viewer'
  const services: AppContext['services'] = {
    workbench: {
      snapshot: () => ({ id: project.id, name: project.name, writable }),
      subscribe: () => () => {},
      async request(endpoint, body) {
        signal.throwIfAborted()
        if (endpoint === 'records.read' && body === undefined) {
          return host.resource(project.id, 'records', collection, signal)
        }
        if (
          writable &&
          endpoint === 'records.save' &&
          body &&
          typeof body === 'object' &&
          !Array.isArray(body) &&
          Object.keys(body).length === 3 &&
          typeof body.id === 'string' &&
          typeof body.previous === 'string' &&
          typeof body.value === 'string'
        ) {
          const { id, previous, value } = body
          return host.command(project.id, { type: 'record.save', collection, id, previous, value })
        }
        throw Error('不支持此项目操作。')
      },
    },
    composer: writable
      ? {
          insertText(text) {
            signal.throwIfAborted()
            if (!text.trim() || bytes(text) > 32000 || hasHidden(text)) throw Error('请检查草稿。')
            start(text)
          },
        }
      : undefined,
    async invokeWorker() {
      throw Error('项目面板不能调用执行节点。')
    },
  }
  const ready = runtime
    .prepare(
      { pluginId: id, generation: 1, version: '1.0.0' },
      app,
      services,
      [{ id: 'space', kind: 'app.panel' }],
      {},
      8000,
    )
    .then(async (candidate) => {
      const panel = candidate.panels.get('space')
      if (signal.aborted || !panel) {
        await candidate.scope.dispose()
        throw Error('项目面板已关闭或未就绪。')
      }
      runtime.publish(candidate)
      return panel
    })
  return {
    ready,
    close() {
      controller.abort()
      return runtime.unload(id)
    },
  }
}
