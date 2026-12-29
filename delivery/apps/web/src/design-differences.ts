import type { Actor, Decision, Design, Task } from '../../../packages/contracts/model.ts'
import type { ScreenSpec } from '../../../packages/contracts/screens.ts'
import { criterionNumbers } from '../../../packages/contracts/criteria-map.ts'
import { roleText, when } from './labels.ts'
import type {
  Difference,
  DifferenceSet,
  RevisionOption,
  Section,
  ChangedField,
} from './compare-types.ts'

const split = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
const parts = (value: string) => Array.from(split.segment(value), (item) => item.segment)

export function compareField(label: string, left?: string, right?: string): ChangedField {
  if (left === undefined) return { label, after: ['', right ?? '', ''] }
  if (right === undefined) return { label, before: ['', left, ''] }
  if (left === right) return { label, before: [left, '', ''], after: [right, '', ''] }
  const a = parts(left),
    b = parts(right)
  let start = 0,
    endA = a.length,
    endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const head = a.slice(0, start).join(''),
    tail = a.slice(endA).join('')
  return {
    label,
    before: [head, a.slice(start, endA).join(''), tail],
    after: [head, b.slice(start, endB).join(''), tail],
  }
}

type Data = Map<string, string>
function row(group: Section, key: string, label: string, left?: Data, right?: Data): Difference {
  const fields: ChangedField[] = []
  let changed = false
  for (const title of new Set([...(left?.keys() ?? []), ...(right?.keys() ?? [])])) {
    const a = left?.get(title),
      b = right?.get(title)
    if (a !== b) changed = true
    fields.push(compareField(title, a, b))
  }
  const state = !left ? 'added' : !right ? 'removed' : changed ? 'changed' : 'same'
  return { key, label, group, state, fields }
}
const fieldName = { list: '列表', form: '表单', summary: '摘要' }
function page(value?: ScreenSpec) {
  if (!value) return undefined
  const data: Data = new Map([
    ['标题', value.title],
    ['说明', value.caption],
    ['类型', fieldName[value.kind]],
  ])
  value.fields.forEach(({ label, value }, i) => {
    data.set('字段 ' + (i + 1) + ' · 名称', label)
    data.set('字段 ' + (i + 1) + ' · 值', value)
  })
  data.set('操作', value.action)
  data.set('空态', value.empty)
  data.set('错误提示', value.error)
  return data
}
const modeLabel = { ready: '正常', loading: '加载中', empty: '空态', error: '异常' }
function verification(value: Design['verification']) {
  if (!value) return undefined
  const { report, actor } = value
  const data: Data = new Map([
    ['结果', value.verdict === 'pass' ? '通过' : '需修改'],
    ['核验人', actor.name + ' · ' + actor.id],
    ['核验时间', value.at],
    ['核验说明', value.notes],
    ['已检查状态', String(report.checked)],
    ['主流程', report.navigated ? '已走查' : '未走查'],
    ['错误重试', report.retried ? '已走查' : '未走查'],
    [
      '布局问题',
      report.issues
        .map((i) => '第 ' + (i.index + 1) + ' 页 · ' + i.width + ' px · ' + modeLabel[i.mode])
        .join('\n') || '无',
    ],
  ])
  return data
}
function task(value: Task | undefined, members: ReadonlyMap<string, string>) {
  if (!value) return undefined
  const name = members.get(value.owner)
  const data: Data = new Map([
    ['标题', value.title],
    ['职责', roleText[value.role]],
    ['负责人', name ? name + ' · ' + value.owner : value.owner],
    ['前置任务', value.dependencies.slice().sort().join('、') || '无'],
    [
      '验收标准',
      criterionNumbers(value.criterionIndices?.slice().sort((a, b) => a - b)) || '未关联',
    ],
  ])
  return data
}
export function compareDesigns(before: Design, after: Design, members: Actor[]): DifferenceSet {
  if (before.revision >= after.revision)
    throw Error('The baseline must precede the selected design')
  const rows: Difference[] = []
  for (const [key, label] of [
    ['solution', '方案说明'],
    ['validation', '验证方法'],
    ['risks', '风险与回退'],
  ] as const)
    rows.push(row('text', key, label, new Map([['', before[key]]]), new Map([['', after[key]]])))
  const total = Math.max(before.screens?.length ?? 0, after.screens?.length ?? 0)
  for (let idx = 0; idx < total; idx++)
    rows.push(
      row(
        'screens',
        'screen-' + idx,
        '原型 · 第 ' + (idx + 1) + ' 页',
        page(before.screens?.[idx]),
        page(after.screens?.[idx]),
      ),
    )
  if (before.verification || after.verification)
    rows.push(
      row(
        'screens',
        'verification',
        '原型验证记录',
        verification(before.verification),
        verification(after.verification),
      ),
    )
  if (!before.submittedPlan || !after.submittedPlan) return { plan: false, rows }
  const names = new Map(members.map((member) => [member.id, member.name]))
  const previous = new Map(before.submittedPlan.map((t) => [t.id, t]))
  const current = new Map(after.submittedPlan.map((t) => [t.id, t]))
  for (const id of new Set([...previous.keys(), ...current.keys()]))
    rows.push(
      row(
        'plan',
        'task-' + id,
        '任务 ' + id,
        task(previous.get(id), names),
        task(current.get(id), names),
      ),
    )
  return { plan: true, rows }
}
export function revisionChoices(current: Design, designs: Design[], decisions: Decision[]) {
  const returns = new Map<number, string>()
  for (const d of decisions)
    if (d.stage === 'review' && d.outcome === 'return' && d.designRevision !== undefined)
      returns.set(d.designRevision, d.reason)
  const option = (design: Design): RevisionOption => ({
    revision: design.revision,
    submitted: !!design.submittedPlan,
    author: design.author.name,
    at: when(design.at),
    returned: returns.get(design.revision),
  })
  const earlier = designs
    .filter((d) => d.revision < current.revision)
    .sort((a, b) => b.revision - a.revision)
  return { current: option(current), earlier: earlier.map(option) }
}
