import { useState, useRef, type ReactNode, type ComponentType } from 'react'
import { FolderOpen } from 'lucide-react'
import './plan-target.css'

type Props = {
  current: string
  project?: string
  choose: (project?: string) => void
  Modal: ComponentType<{ title: string; close: () => void; children: ReactNode }>
}
export function PlanTarget({ current, project, choose, Modal }: Props) {
  const [open, show] = useState(false)
  const [entry, set] = useState('')
  const [error, fail] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  function select(project?: string) {
    choose(project)
    show(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  return (
    <div className="plan-target">
      <div className="plan-summary">
        <FolderOpen size={16} />
        <strong>{project ? '新装项目 · ' + project : '当前项目 · ' + current}</strong>
        <button
          ref={trigger}
          className="link"
          onClick={() => {
            if (project) select()
            else {
              fail('')
              show(true)
            }
          }}
        >
          {project ? '回到当前项目' : '为新项目配置'}
        </button>
      </div>
      {project && (
        <p role="status">
          仅新增接入项。请使用相同项目编号创建实例，凭据清单以目标主机核对结果为准。
        </p>
      )}
      {open && (
        <Modal title="为新项目配置" close={() => show(false)}>
          <form
            className="form-frame"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (!/^[A-Z][A-Z0-9]{1,11}$/.test(entry)) {
                fail('请输入 2 至 12 位大写字母或数字，以字母开头。')
                field.current?.focus()
                return
              }
              select(entry)
            }}
          >
            <div className="form-fields">
              <fieldset>
                <label>
                  新装项目编号
                  <input
                    ref={field}
                    value={entry}
                    onChange={(e) => {
                      set(e.target.value.toUpperCase())
                      fail('')
                    }}
                    aria-invalid={!!error}
                    required
                    autoComplete="off"
                    placeholder="SHOP"
                  />
                </label>
                {error && (
                  <p className="bad" role="alert">
                    {error}
                  </p>
                )}
                <p className="muted">
                  从空配置开始，仅新增接入项。当前草稿会单独保留，刷新或切换项目时清空。
                </p>
              </fieldset>
            </div>
            <footer className="actions">
              <button className="outline" type="button" onClick={() => show(false)}>
                取消
              </button>
              <span className="grow" />
              <button type="submit" className="primary">开始配置</button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  )
}
