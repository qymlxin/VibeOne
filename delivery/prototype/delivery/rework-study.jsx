import { useState } from 'react'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import { ReworkPreview, ReworkRecord } from '../../apps/web/src/rework-view.tsx'
import { affectedTaskIds } from '../../packages/contracts/rework.ts'
import '../../apps/web/src/form-frame.css'

const titles = [
  '按门店筛选订单',
  '导出任务参数校验',
  '门店权限校验',
  '多门店导出回归',
  '统一下载文件名',
]
const members = ['韩旭', '章颖', '陈舟'].map((name, index) => ({ name, id: 'm' + index }))
const at = '2026-12-18T07:31:00Z'
const modes = {
  acceptance: '验收退回',
  code: '代码评审退回',
  manual: '手动重开',
  legacy: '旧退回记录',
  unlinked: '旧完成记录',
  retry: '证据读取失败',
  long: '长名称',
  history: '评审历史',
  many: '百项任务',
}
function setup(mode) {
  const tasks = Array.from({ length: mode === 'many' ? 100 : 5 }, (_, i) => ({
    id: 'T-' + (i + 1),
    title:
      mode === 'long' && i === 0
        ? 'LongExportConfigurationKey'.repeat(10)
        : (titles[i] ?? '改动覆盖 ' + (i + 1)),
    owner: members[i % 3].id,
    dependencies: [[], ['T-1'], ['T-1'], ['T-2', 'T-3'], []][i] ?? ['T-' + i],
    status: mode === 'manual' && i === 2 ? 'doing' : mode === 'manual' && i === 3 ? 'todo' : 'done',
    evidence: mode === 'manual' && (i === 2 || i === 3) ? undefined : '不可提前加载的任务完成证据',
  }))
  return {
    tasks,
    members:
      mode === 'long'
        ? [{ ...members[0], name: 'LongMemberName'.repeat(15) }, ...members.slice(1)]
        : members,
  }
}
const acceptance = {
  revision: 8,
  criteria: [
    '导出内容仅含所选门店',
    '发起人离职后中止处理',
    '导出耗时不超过 30 秒',
    '文件名匹配业务时区',
  ],
  checks: ['failed', 'blocked', 'failed', 'passed'].map((verdict, i) => ({
    criterion: i === 3 ? 2 : i,
    revision: 8,
    verdict,
    evidence: '不可提前加载的测试记录',
  })),
}
function before(mode, tasks, selected) {
  const reopened = affectedTaskIds(tasks, selected)
  const rework = {
    revision: 15,
    selected,
    prior: reopened.map((id) => {
      const i = tasks.findIndex((t) => t.id === id)
      const t = tasks[i]
      return {
        id,
        owner: t.owner,
        status: t.status,
        sequence: t.evidence && mode !== 'unlinked' ? 95 + i : undefined,
        evidenceSha256: t.evidence ? 'ab42'.repeat(16) : undefined,
      }
    }),
  }
  const base = { actor: members[1], at, rework: mode === 'legacy' ? undefined : rework }
  return mode === 'manual'
    ? base
    : {
        ...base,
        stage: mode === 'code' ? 'codeReview' : 'acceptance',
        outcome: 'return',
        revision: 8,
        reopened,
        reason: '请修复跨门店订单混入的问题，再复测离职账号的权限。',
        acceptance: mode === 'code' ? undefined : acceptance,
      }
}

function Preview({ Modal, close, submit, plan, mode }) {
  const manual = mode === 'manual'
  const fields = useFormFocus('')
  const [error, show] = useState(false)
  return (
    <Modal
      title={manual ? '重开任务 · T-1' : (mode === 'code' ? '代码评审' : '业务验收') + ' · VO-128'}
      close={close}
    >
      <form
        className="form-frame"
        onSubmit={(e) => {
          e.preventDefault()
          const direct = manual ? ['T-1'] : new FormData(e.currentTarget).getAll('reopened')
          if (!direct.length) return show(true)
          submit(direct)
        }}
      >
        <div className="form-fields" ref={fields}>
          <fieldset>
            {error && <p role="alert">请至少选择一项需要返工的任务</p>}
            <ReworkPreview
              {...plan}
              manual={manual ? 'T-1' : undefined}
              acceptance={manual || mode === 'code' ? undefined : acceptance}
            />
            {!manual && (
              <label>
                评审意见
                <textarea
                  name="reason"
                  rows={2}
                  defaultValue="请修复跨门店订单混入的问题，再复测离职账号的权限。"
                  required
                />
              </label>
            )}
          </fieldset>
        </div>
        <footer className="actions">
          <button type="button" className="outline" onClick={close}>
            取消
          </button>
          <span className="grow" />
          <button className="primary" type="submit">
            {manual ? '重开任务' : '确认退回'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function Example({ mode, Modal }) {
  const plan = setup(mode)
  const [choice, select] = useState(
    ['legacy', 'retry', 'unlinked', 'history'].includes(mode) ? ['T-1'] : undefined,
  )
  const [visible, show] = useState(false)
  const [result, notify] = useState('')
  const [retried, retry] = useState(false)
  const entry = choice && before(mode, plan.tasks, choice)
  const history = mode === 'history'
  const tasks = plan.tasks.map((t) =>
    choice && affectedTaskIds(plan.tasks, choice).includes(t.id) ? { ...t, status: 'todo' } : t,
  )
  return (
    <>
      <div className="heading" style={{ marginTop: 28 }}>
        <h1>{history ? '评审记录' : '开发任务'}</h1>
        {!choice && (
          <button type="button" className="primary" onClick={() => show(true)}>
            {mode === 'manual' ? '重开任务' : '退回修改'}
          </button>
        )}
      </div>
      <div className="meta">VO-128 · 订单按门店导出</div>
      {history && <p>{entry.reason}</p>}
      {choice && (
        <ReworkRecord
          entry={entry}
          members={plan.members}
          tasks={tasks}
          read={async (v, id) => {
            await new Promise((resolve) => setTimeout(resolve, 150))
            if (mode === 'retry' && !retried) {
              retry(true)
              throw Error('unavailable')
            }
            return {
              actor: members[0],
              at,
              sequence: 95 + plan.tasks.findIndex((t) => t.id === id),
              evidence: '提交 5bf29a · 原导出实现\n<em>纯文本</em>',
            }
          }}
          openTask={history ? undefined : (id) => notify('定位 ' + id)}
          review={() => notify('打开评审记录')}
        />
      )}
      <output>{result}</output>
      {visible && (
        <Preview
          Modal={Modal}
          close={() => show(false)}
          submit={(ids) => {
            select(ids)
            show(false)
          }}
          plan={plan}
          mode={mode}
        />
      )}
    </>
  )
}
export function ReworkStudy({ Modal }) {
  const [mode, select] = useState('acceptance')
  const [dark, toggle] = useState(false)
  return (
    <main style={{ maxWidth: 860, margin: '0 auto', padding: 16, overflowWrap: 'anywhere' }}>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="模拟状态" value={mode} onChange={(e) => select(e.target.value)}>
          {Object.entries(modes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="link"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          切换主题
        </button>
      </div>
      <Example key={mode} mode={mode} Modal={Modal} />
    </main>
  )
}
