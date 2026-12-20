import { createContext, useContext, useState, useEffect, type ReactNode } from 'react'
import type { Requirement, Intake, Definition } from '../../../packages/contracts/model.ts'
import type { Applied, Command } from '../../../packages/contracts/commands.ts'
import { useApp } from '../src/api.ts'
import { Form, MemberSelect, value, lines } from '../src/ui.tsx'
import { priorityText } from '../src/labels.ts'

export interface Editor {
  title: string
  submit: string
  fields?: ReactNode
  danger?: boolean
  command: (form: FormData) => Command
  after?: (result: Applied) => void
}
const EditContext = createContext<((editor: Editor) => void) | null>(null)
export function useEdit() {
  const edit = useContext(EditContext)
  if (!edit) throw Error('Editor outside project')
  return edit
}

export function EditorProvider({ children }: { children: ReactNode }) {
  const [editor, edit] = useState<Editor>()
  const { apply, current } = useApp()
  useEffect(() => edit(undefined), [current.id, current.tab])
  // Capture an immutable command factory when the dialog opens. Background
  // refreshes must never silently retarget a review to a more recent draft.
  return (
    <EditContext.Provider value={edit}>
      {children}
      {editor && (
        <Form
          title={editor.title}
          submit={editor.submit}
          close={() => edit(undefined)}
          danger={editor.danger}
          success="已保存"
          send={async (f, _action, key) => {
            const result = await apply(editor.command(f), key)
            editor.after?.(result)
          }}
        >
          {editor.fields}
        </Form>
      )}
    </EditContext.Provider>
  )
}

export function note(label: string, name = 'reason', initial = '', max = 2400) {
  return (
    <label>
      {label}
      <textarea required name={name} defaultValue={initial} maxLength={max} rows={3} />
    </label>
  )
}
export function line(label: string, name: string, initial = '') {
  return (
    <label>
      {label}
      <input required name={name} defaultValue={initial} maxLength={180} />
    </label>
  )
}
export function revision(item: Requirement) {
  return { id: item.id, version: item.version }
}

export function useDefinition() {
  const edit = useEdit()
  const { go } = useApp()
  return (item?: Requirement, source?: Intake) => {
    const initial = source?.text.trim() ?? ''
    edit({
      title: item ? '修改需求' : '新建需求',
      submit: item ? '保存修改' : '创建需求',
      fields: (
        <>
          {source && (
            <p>
              来源 · {source.author} / {source.origin}
            </p>
          )}
          {line('需求标题', 'title', item?.title ?? initial.split('\n')[0]!.slice(0, 180))}
          {note('需求说明', 'description', item?.description ?? initial, 12000)}
          {note('验收标准（每行一条）', 'criteria', item?.criteria.join('\n') ?? '', 72030)}
          <MemberSelect selected={item?.owner} />
          <div className="cluster-pair">
            <label>
              优先级
              <select name="priority" defaultValue={item?.priority ?? 2}>
                {priorityText.map((v, i) => (
                  <option key={i} value={i}>
                    P{i} · {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              截止日（可选）
              <input type="date" name="due" defaultValue={item?.due} />
            </label>
          </div>
        </>
      ),
      command: (f) => {
        const criteria = lines(f, 'criteria')
        if (!criteria.length || criteria.length > 30 || criteria.some((c) => c.length > 2400))
          throw Error('请填写 1 至 30 条标准，每条最多 2400 字')
        const due = value(f, 'due')
        const d: Definition = {
          title: value(f, 'title'),
          description: value(f, 'description'),
          owner: value(f, 'owner'),
          criteria,
          priority: Number(value(f, 'priority')) as Definition['priority'],
          ...(due && { due }),
        }
        return item
          ? { type: 'requirement.update', ...revision(item), value: d }
          : { type: 'requirement.create', items: source ? [source.id] : [], value: d }
      },
      after: (result) => go('work', result.id),
    })
  }
}
