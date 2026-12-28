import { useState } from 'react'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import { ReviewerView } from '../../apps/web/src/reviewer-view.tsx'
import '../../apps/web/src/form-frame.css'

const choices = {
  design: '方案送审',
  code: '代码送审',
  available: '方案评审',
  acceptance: '逐条验收',
  blocked: '缺少独立评审人',
  alternate: '换人送审',
  admin: '管理权限',
  standard: '普通评审',
  long: '长名称',
  empty: '无人',
  changed: '需求变化',
  unavailable: '读取失败',
  withdrawn: '已撤回',
}
const person = (id, name, conflict) => ({ id, name, conflict })
const owner = person('han', '韩旭', 'submitter')
const author = person('xu', '许言', 'author')
const manager = person('lin', '林知夏')
const replacement = person('chen', '陈舟')
const eligible = [
  person('zhang', '章颖'),
  person('sun', '章颖'),
  manager,
  ...Array.from({ length: 6 }, (_, i) => person('team' + (i + 1), '候选人 ' + (i + 1))),
]
function decision(mode) {
  const preview = ['design', 'code', 'alternate', 'changed'].includes(mode)
  const code = ['code', 'acceptance', 'blocked'].includes(mode)
  const none = ['blocked', 'alternate', 'admin', 'empty'].includes(mode)
  const many =
    mode === 'long' ? [person('a'.repeat(128), 'Reviewer'.repeat(24)), ...eligible] : eligible
  const separate = mode !== 'standard'
  return {
    stage: mode === 'acceptance' ? 'acceptance' : code ? 'codeReview' : 'review',
    preview,
    separate,
    eligible: none ? [] : separate ? many : [person('xu', '许言'), person('han', '韩旭')],
    excluded:
      !separate || mode === 'empty'
        ? []
        : mode === 'alternate' || mode === 'admin'
          ? [owner]
          : [owner, code ? person('xu', '许言', 'finisher') : author],
    administrator: none ? owner : manager,
    alternate: mode === 'alternate' ? { submitter: replacement, signer: owner } : undefined,
  }
}
function Preview({ Modal, close, submit, children }) {
  const fields = useFormFocus('')
  return (
    <Modal title="提交评审" close={close}>
      <form
        className="form-frame"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="form-fields" ref={fields}>
          <fieldset>
            <div className="note">
              <strong>VO-128 · 订单按门店导出</strong>
              <p>本次送审包含 3 项开发任务。</p>
            </div>
            {children}
            <label>
              变更证据
              <input name="evidence" defaultValue="评审记录 127" />
            </label>
          </fieldset>
        </div>
        <footer className="actions">
          <button type="button" className="outline" onClick={close}>
            取消
          </button>
          <span className="grow" />
          <button className="primary" type="submit">
            确认送审
          </button>
        </footer>
      </form>
    </Modal>
  )
}
export function ReviewerStudy({ Modal }) {
  const [mode, select] = useState('available')
  const [dark, toggle] = useState(false)
  const [visible, show] = useState(false)
  const [outcome, notify] = useState('')
  const options = decision(mode)
  const panel = (
    <ReviewerView
      key={mode}
      options={options}
      admin={mode === 'admin' || mode === 'alternate'}
      problem={['unavailable', 'changed'].includes(mode) ? mode : undefined}
      manage={() => notify('打开成员与权限')}
      retry={() => select('available')}
    />
  )
  return (
    <main style={{ maxWidth: 900, margin: '0 auto', padding: '18px', overflowWrap: 'anywhere' }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <select
          aria-label="模拟状态"
          value={mode}
          onChange={(e) => {
            select(e.target.value)
            notify('')
          }}
        >
          {Object.entries(choices).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          className="link"
          type="button"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          切换主题
        </button>
      </div>
      <div className="heading" style={{ marginTop: 30 }}>
        <h1>订单按门店导出</h1>
        {options.preview && (
          <button className="primary" onClick={() => show(true)}>
            提交评审
          </button>
        )}
      </div>
      <div className="meta">VO-128 · {mode === 'withdrawn' ? '已撤回' : '星云商城'}</div>
      {!options.preview && mode !== 'withdrawn' && panel}
      <h3>验收标准</h3>
      <p>本次导出只含所选门店订单。</p>
      <output>{outcome}</output>
      {visible && (
        <Preview
          Modal={Modal}
          close={() => show(false)}
          submit={() => {
            notify('已提交')
            show(false)
          }}
        >
          {panel}
        </Preview>
      )}
    </main>
  )
}
