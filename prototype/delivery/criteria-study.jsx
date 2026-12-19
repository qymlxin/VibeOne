import { useState } from 'react'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import {
  CriteriaPanel,
  CriterionPicker,
  RemovalWarning,
  CoverageCount,
  CriterionLinks,
} from '../../apps/web/src/criteria-view.tsx'
import { criteriaMap } from '../../packages/contracts/criteria-map.ts'
import { TaskProof } from '../../apps/web/src/task-proof.tsx'
import '../../apps/web/src/checklist.css'
import '../../apps/web/src/form-frame.css'
const choices = {
  draft: '拆解任务',
  current: '进行中的任务',
  review: '送审方案',
  acceptance: '本次验收',
  history: '验收退回记录',
  empty: '未拆解',
  legacy: '无关联旧计划',
  long: '同名和长文本',
  dense: '完整容量',
  failed: '证据读取失败',
  stale: '版本冲突',
}
const titles = ['按门店筛选订单', '校验门店权限', '批量导出耗时测试', '上传归档']
const standards = [
  '下载结果只含指定门店订单',
  '离职账号无权下载文件',
  '导出耗时小于 30 秒',
  '导出后生成审计记录',
]
const members = [
  { id: 'chen', name: '陈舟' },
  { id: 'sun', name: '孙颖' },
]
function plan(mode) {
  const criteria =
    mode === 'dense'
      ? Array.from({ length: 30 }, (_, i) => '验收标准 ' + (i + 1))
      : mode === 'long'
        ? [standards[0], standards[0], 'UnbrokenCriterion'.repeat(110), '下载后显示导出记录']
        : standards
  const tasks = Array.from(
    { length: mode === 'dense' ? 100 : mode === 'empty' ? 0 : 4 },
    (_, i) => ({
      id: 'T-' + (i + 1),
      title:
        mode === 'long' && i === 0
          ? 'LongTaskName'.repeat(14)
          : (titles[i] ?? '补充工作 ' + (i + 1)),
      status:
        mode === 'current'
          ? ['doing', 'todo', 'done', 'todo'][i]
          : mode === 'acceptance'
            ? 'done'
            : 'todo',
      owner: members[i % 2].id,
      dependencies: mode === 'current' && i === 1 ? ['T-1'] : [],
      criterionIndices:
        mode === 'legacy'
          ? undefined
          : mode === 'dense'
            ? criteria.map((_, i) => i)
            : [[0, 2], [0], [], []][i],
    }),
  )
  return { criteria, tasks, members }
}

function Editor({ Modal, close, mode, plan, save, remove }) {
  const [error, set] = useState('')
  const form = useFormFocus(error)
  const task = plan.tasks[0]
  return (
    <Modal title={remove ? '移除任务 · T-1' : '编辑任务 T-1'} close={close}>
      <form
        className="form-frame"
        onSubmit={(e) => {
          e.preventDefault()
          if (mode === 'stale') return set('内容已更新，请刷新并核对后重试')
          const selected = new FormData(e.currentTarget).getAll('criterionIndices').map(Number)
          save(
            remove
              ? plan.tasks.slice(1)
              : [{ ...task, criterionIndices: selected }, ...plan.tasks.slice(1)],
          )
        }}
      >
        <div className="form-fields" ref={form}>
          <fieldset>
            {error && <p role="alert">{error}</p>}
            {remove ? (
              <>
                <p>只从当前任务计划移除，已送审记录会保留。</p>
                <RemovalWarning {...plan} id="T-1" />
              </>
            ) : (
              <>
                <label>
                  任务名称
                  <input name="title" defaultValue={task.title} />
                </label>
                <label>
                  负责人
                  <select>
                    <option>陈舟</option>
                  </select>
                </label>
                <CriterionPicker {...plan} task={task} />
              </>
            )}
          </fieldset>
        </div>
        <footer className="actions">
          <button type="button" className="outline" onClick={close}>
            取消
          </button>
          <span className="grow" />
          <button type="submit" className="primary">
            {remove ? '移除任务' : '保存任务'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function Example({ Modal, mode }) {
  const [data, set] = useState(() => plan(mode))
  const [editing, show] = useState()
  const [out, notify] = useState('')
  const [retried, retry] = useState(false)
  const frozen = ['review', 'legacy'].includes(mode)
  const acceptance = ['history', 'acceptance', 'failed'].includes(mode)
  const archive = acceptance && mode !== 'acceptance'
  const editable = ['draft', 'long', 'stale', 'dense'].includes(mode)
  const states = archive
    ? data.tasks.map((t, i) => ({
        id: t.id,
        status: 'done',
        owner: 'sun',
        completedBy: 'sun',
        sequence: i + 35,
        evidenceSha256: 'ab92'.repeat(16),
      }))
    : undefined
  const rows = criteriaMap(data.criteria, data.tasks, states)
  const locate = archive || frozen ? undefined : (id) => notify('定位到 ' + id)
  async function read(revision, id) {
    await new Promise((resolve) => setTimeout(resolve, 90))
    if (mode === 'failed' && !retried) {
      retry(true)
      throw Error('Unavailable')
    }
    return {
      sequence: states.find((t) => t.id === id).sequence,
      actor: members[1],
      at: '2026-12-18T06:42:14Z',
      evidence: '提交 b1a3 · <em>原验收时的任务证据</em>',
    }
  }
  return (
    <>
      <h1 style={{ fontSize: 22, margin: '30px 0 6px' }}>订单按门店导出</h1>
      <div className="meta">VO-128 · {choices[mode]}</div>
      {acceptance ? (
        <div className="qa-list">
          <CoverageCount rows={rows} caption={archive ? '验收时覆盖' : '任务覆盖'} />
          <div className="qa-head" style={{ marginTop: 12 }}>
            <strong>逐条验收</strong>
            <span role="status">1 / 4 已通过</span>
          </div>
          {rows.map((row) => (
            <section className="qa-row" key={row.index}>
              <div className="qa-head">
                <span
                  className={row.index === 0 ? 'qa-failed' : row.index === 1 ? 'qa-passed' : ''}
                >
                  {row.index === 0 ? '未通过' : row.index === 1 ? '通过' : '待测'}
                </span>
                <small>标准 {row.index + 1}</small>
              </div>
              <div className="qa-criterion">{row.title}</div>
              <CriterionLinks
                row={row}
                members={members}
                locate={locate}
                proof={
                  archive
                    ? (prior) => (
                        <TaskProof
                          prior={prior}
                          label="验收时的完成证据"
                          revision={12}
                          read={read}
                        />
                      )
                    : undefined
                }
              />
            </section>
          ))}
        </div>
      ) : (
        <CriteriaPanel {...data} frozen={frozen} locate={locate} />
      )}
      {editable && (
        <div className="actions" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="outline" onClick={() => show('edit')}>
            编辑任务 T-1
          </button>
          <button type="button" className="outline" onClick={() => show('remove')}>
            移除任务 T-1
          </button>
        </div>
      )}
      {editing && (
        <Editor
          mode={mode}
          plan={data}
          Modal={Modal}
          remove={editing === 'remove'}
          close={() => show(undefined)}
          save={(tasks) => {
            set({ ...data, tasks })
            show(undefined)
            notify('已保存')
          }}
        />
      )}
      <output>{out}</output>
    </>
  )
}

export function CriteriaStudy({ Modal }) {
  const [mode, select] = useState('draft')
  const [dark, toggle] = useState(false)
  return (
    <main style={{ maxWidth: 830, margin: '0 auto', padding: 16, overflowWrap: 'anywhere' }}>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="模拟状态" value={mode} onChange={(e) => select(e.target.value)}>
          {Object.entries(choices).map(([key, label]) => (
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
