// Compile once. Mutable snapshots and plugin routes are per WebAssembly instance.
import type { Task } from '../../../packages/contracts/model.ts'

type Native = {
  reset(count: number): number
  set_state(index: number, state: number): number
  depends_on(index: number, prerequisite: number): number
  summarize(): number
  is_ready(index: number): number
  plugin_prepare(instance: number, plugin: number, generation: number): number
  plugin_commit(instance: number, generation: number): number
  plugin_abort(instance: number, generation: number): number
  plugin_disable(instance: number, generation: number): number
  plugin_active(instance: number): number
  plugin_highest(instance: number): number
}

let compiled: Promise<WebAssembly.Module> | undefined
async function compile() {
  const url = new URL(
    '../../../crates/client-core/target/wasm32-unknown-unknown/release/vibeone_client_core.wasm',
    import.meta.url,
  )
  const response = await fetch(url, { mode: 'same-origin', redirect: 'error' })
  if (!response.ok) throw Error('客户端内核加载失败')
  return WebAssembly.compile(await response.arrayBuffer())
}

async function core() {
  compiled ??= compile().catch((cause) => {
    compiled = undefined
    throw cause
  })
  const instance = await WebAssembly.instantiate(await compiled)
  return instance.exports as unknown as Native
}

const pluginErrors = [
  '',
  '插件代次无效',
  '插件实例无法更换身份',
  '插件代次重复或过期',
  '插件实例正在准备新版本',
  '插件候选已失效',
  '活动插件代次已变更',
  '插件实例数已达上限',
  '插件实例不存在',
]

function checked(status: number, errors: string[]) {
  if (status < 0) throw Error(errors[-status] ?? '客户端内核校验失败')
  return status
}

function generationNumber(generation: number) {
  // Validate before JS integer coercion can wrap a stale value to a live generation.
  if (!Number.isSafeInteger(generation) || generation < 1 || generation > 0x7fff_ffff)
    throw Error(pluginErrors[1])
  return generation
}

function identifier(key: string) {
  if (
    typeof key !== 'string' ||
    !key ||
    key.length > 512 ||
    key.trim() !== key ||
    key.includes('\0')
  )
    throw Error('插件标识无效')
  return key
}

export async function createRegistry() {
  const native = await core()
  const instances = new Map<string, number>()
  const plugins = new Map<string, number>()
  const handle = (instance: string) => instances.get(identifier(instance)) ?? 0
  function operation(call: Native['plugin_commit']) {
    return (instance: string, generation: number) => {
      checked(call(handle(instance), generationNumber(generation)), pluginErrors)
    }
  }
  return {
    prepare(instance: string, plugin: string, generation: number) {
      const index = handle(instance) || instances.size + 1
      const id = plugins.get(identifier(plugin)) ?? plugins.size + 1
      checked(native.plugin_prepare(index, id, generationNumber(generation)), pluginErrors)
      // The Rust limit bounds both maps. Failed reservations never consume JS handles.
      instances.set(instance, index)
      plugins.set(plugin, id)
    },
    commit: operation(native.plugin_commit),
    abort: operation(native.plugin_abort),
    disable: operation(native.plugin_disable),
    active: (instance: string) => native.plugin_active(handle(instance)),
    highest: (instance: string) => native.plugin_highest(handle(instance)),
  }
}

export type PluginRegistry = Awaited<ReturnType<typeof createRegistry>>

const planErrors = [
  '',
  '每项需求最多 100 个任务',
  '前置任务已不存在，请重新选择',
  '任务状态无效',
  '任务不能依赖自身',
  '请移除重复的前置任务',
  '每个任务最多 50 个前置任务',
  '任务间存在循环依赖，请修改后再试。',
]
type Node = Pick<Task, 'id' | 'status' | 'dependencies'>
export async function createPlanner() {
  const native = await core()
  return (tasks: Node[]) => {
    checked(native.reset(tasks.length), planErrors)
    const index = new Map(tasks.map((task, i) => [task.id, i]))
    if (index.size !== tasks.length) throw Error('任务标识重复')
    for (const [i, task] of tasks.entries()) {
      checked(native.set_state(i, ['todo', 'doing', 'done'].indexOf(task.status)), planErrors)
      for (const dep of task.dependencies)
        checked(native.depends_on(i, index.get(dep) ?? -1), planErrors)
    }
    const counts = checked(native.summarize(), planErrors)
    return {
      ready: counts & 255,
      doing: (counts >>> 8) & 255,
      done: (counts >>> 16) & 255,
      waiting: counts >>> 24,
      canStart: new Set(tasks.filter((_, i) => native.is_ready(i)).map((t) => t.id)),
    }
  }
}

export type Planner = Awaited<ReturnType<typeof createPlanner>>
