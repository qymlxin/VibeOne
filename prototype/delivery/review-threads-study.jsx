import { useState, useRef } from 'react'
import { Sun, Moon } from 'lucide-react'
import {
  ReviewFields,
  ReviewBoard,
  ReviewWarning,
  findingLabels,
} from '../../apps/web/src/review-threads-view.tsx'
import { findingOpen } from '../../packages/contracts/review-threads.ts'
const targets = [
  { value: 'solution', label: '方案说明' },
  { value: 'screen:1', label: '页面 2 · 文件下载' },
  { value: 'task:T-2', label: '任务 T-2 · 保存最近一次导出记录' },
  { value: 'criterion:0', label: '验收标准 1 · 订单导出失败后可以重新生成' },
]
const reviewer = { name: '谢时雨', id: 'reviewer' }
const author = { name: '陈一然', id: 'engineer' }
const at = new Date().toISOString()
const example = {
  id: 'R-1',
  stage: 'review',
  actor: reviewer,
  at,
  label: '页面 2 · 文件下载',
  anchor: 'screen:1',
  note: '导出期间网络断开，再次点击下载会生成两份文件吗？请补充失败后重试的状态。',
  submittedRevision: 12,
  designRevision: 1,
  events: [],
}
export function ReviewThreadsStudy({ Modal }) {
  const atBoard = useRef(false)
  const [items, set] = useState([example])
  const [version, revise] = useState(1)
  const [history, select] = useState(false)
  const [readOnly, read] = useState(false)
  const [returned, back] = useState(false)
  const [conflict, block] = useState(false)
  const [dark, theme] = useState(false)
  const [modal, open] = useState(null)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [broken, disconnect] = useState(false)
  const close = () => {
    if (!busy) {
      open(null)
      fail('')
    }
  }
  const offered = version === 1 ? 12 : 18
  const pending = items.filter(findingOpen)
  const allowed = !readOnly && !returned && !history
  const review = allowed && !conflict
  const reason = history
    ? '历史版本仅供查看。'
    : returned
      ? '修改后重新送审，评审人再核对这些问题。'
      : readOnly
        ? '当前身份仅可查看。'
        : conflict
          ? '本轮由你送审，可回复问题。请由其他评审人核对。'
          : undefined
  function submit(event) {
    event.preventDefault()
    const body = new FormData(event.currentTarget)
    const note = String(body.get('note')).trim()
    if (!note) return fail('请填写内容')
    if (broken) {
      disconnect(false)
      return fail('本次保存失败，请核对后重试。')
    }
    wait(true)
    const target = targets.find((t) => t.value === body.get('anchor'))
    const record = {
      note,
      at,
      revision: Date.now(),
      submittedRevision: offered,
      actor: modal.action === 'reply' ? author : reviewer,
    }
    setTimeout(() => {
      if (modal.action === 'open')
        set([
          ...items,
          {
            ...record,
            id: 'R-' + (items.length + 1),
            stage: 'review',
            designRevision: version,
            label: target.label,
            anchor: target.value,
            events: [],
          },
        ])
      else
        set(
          items.map((f) =>
            f.id === modal.finding.id
              ? { ...f, events: [...f.events, { ...record, action: modal.action }] }
              : f,
          ),
        )
      wait(false)
      fail('')
      open(null)
      requestAnimationFrame(() => document.querySelector('.finding-board')?.focus())
    }, 240)
  }
  const label = modal && findingLabels[modal.action]
  return (
    <main className="group-study review-sample">
      <div className="section-title">
        <h1>批量导出订单</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
      <p>
        VO-128 · {returned ? '设计' : '方案评审'} · 方案 v{history ? 1 : version} · 送审 #
        {history ? 12 : offered}
      </p>
      <div className="filters">
        <button className="outline" onClick={() => read(!readOnly)}>
          {readOnly ? '恢复权限' : '只读'}
        </button>
        <button className="outline" onClick={() => block(!conflict)}>
          {conflict ? '独立评审人' : '送审人'}
        </button>
        <button className="outline" onClick={() => set([])}>
          清空示例
        </button>
        <button className="outline" onClick={() => disconnect(true)}>
          模拟保存失败
        </button>
        {history && (
          <button className="outline" onClick={() => select(false)}>
            回到最新版本
          </button>
        )}
      </div>
      <ReviewBoard
        current={history ? 1 : version}
        items={history ? items.filter((x) => x.designRevision === 1) : items}
        canAdd={review}
        canReview={review}
        canReply={allowed}
        edit={open}
        reason={reason}
        assist={allowed ? (f) => open({ action: 'ai', finding: f }) : undefined}
        jump={history ? undefined : () => select(true)}
      />
      {review && pending.length > 0 && (
        <button
          type="button"
          className="outline"
          onClick={() => {
            atBoard.current = false
            open({ action: 'decide' })
          }}
        >
          评审方案
        </button>
      )}
      {review && (
        <button
          className="primary"
          disabled={!!pending.length}
          onClick={() => open({ action: 'approve' })}
        >
          确认通过
        </button>
      )}
      {review && (
        <button className="outline" onClick={() => back(true)}>
          退回修改
        </button>
      )}
      {returned && (
        <button
          className="primary"
          onClick={() => {
            revise(2)
            back(false)
          }}
        >
          修订后重新送审
        </button>
      )}
      {modal?.action === 'decide' && (
        <Modal
          title="方案评审"
          close={close}
          afterClose={() =>
            atBoard.current ? document.querySelector('.finding-board') : undefined
          }
        >
          <ReviewWarning
            count={pending.length}
            view={() => {
              atBoard.current = true
              close()
            }}
          />
          <label>
            评审结论
            <select defaultValue="return">
              <option disabled value="approve">
                通过
              </option>
              <option value="return">退回修改</option>
            </select>
          </label>
        </Modal>
      )}
      {modal && modal.action !== 'decide' && (
        <Modal
          title={label?.[0] ?? (modal.action === 'ai' ? '发起 AI 协作' : '确认通过')}
          close={close}
        >
          {modal.action === 'ai' ? (
            <>
              <label>
                补充要求（可选）
                <textarea
                  name="instruction"
                  rows={6}
                  defaultValue={
                    '请只读分析评审问题 ' +
                    modal.finding.id +
                    ' · ' +
                    modal.finding.label +
                    '\n' +
                    modal.finding.note
                  }
                />
              </label>
              <p>仅供预览，不会提交执行。</p>
            </>
          ) : modal.action === 'approve' ? (
            <p>演示完成</p>
          ) : (
            <form onSubmit={submit}>
              <ReviewFields mode={modal} targets={targets} submitted={offered} />
              {error && <p role="alert">{error}</p>}
              <div className="finding-actions">
                <button className="outline" type="button" onClick={close} disabled={busy}>
                  取消
                </button>
                <button className="primary" disabled={busy} type="submit">
                  {busy ? '保存中' : label[1]}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </main>
  )
}
