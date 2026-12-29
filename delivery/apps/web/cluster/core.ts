import type { Task } from '../../../packages/contracts/model.ts'

import {
  moduleLoader,
  checked,
  createRegistry as create,
  type PluginABI,
} from '../shared/registry.ts'
export { type PluginRegistry } from '../shared/registry.ts'

type DeliveryABI = PluginABI & {
  reset(count: number): number
  set_state(index: number, state: number): number
  depends_on(index: number, prerequisite: number): number
  summarize(): number
  is_ready(index: number): number
}

const core = moduleLoader<DeliveryABI>(
  new URL(
    '../../../crates/client-core/target/wasm32-unknown-unknown/release/vibeone_client_core.wasm',
    import.meta.url,
  ),
)
export const createRegistry = () => create(core)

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
