import { useRef, useState, type FormEvent } from 'react'
import { ArchiveRestore, CircleSlash2, Undo2 } from 'lucide-react'
import type { Requirement, Withdrawal, Stage } from '../../../packages/contracts/model.ts'
import type { WithdrawalCommand as Submission } from '../../../packages/contracts/commands.ts'
import type { WithdrawalLock } from '../../../packages/contracts/views.ts'
import { DownstreamHint } from './dependency-view.tsx'
import { stagesText, when } from './labels.ts'
import type { Modal as Dialog } from './ui.tsx'
import { useFormFocus } from './form-focus.ts'
import './withdrawal-view.css'

export const workFilters = {
  active: '进行中',
  all: '全部',
  following: '已关注',
  mine: '我负责',
  withdrawn: '已撤回',
}
// A retry may return an older successful revision even after a teammate reversed it.
export function withdrawalResult(
  item: Pick<Requirement, 'status' | 'version' | 'stage'>,
  acknowledged: number,
) {
  const withdrawn = item.status === 'withdrawn'
  const scope: keyof typeof workFilters = withdrawn
    ? 'withdrawn'
    : item.stage === 'done'
      ? 'all'
      : 'active'
  const message =
    item.version > acknowledged
      ? '操作已记录，需求已有后续变更'
      : item.version < acknowledged
        ? '操作已记录，请刷新以查看最新状态'
        : withdrawn
          ? '需求已撤回，历史记录已保留'
          : '需求已恢复，请核对排期'
  return { scope, message }
}
type Ref = { id: string; version: number }
export type Intent = Ref & {
  title: string
  stage: Stage
  pending: number
  downstream?: number
  iteration?: Ref & { name: string }
  withdrawal?: Withdrawal
  recheck: boolean
}
const blocked: Record<WithdrawalLock, [string, string]> = {
  run: ['请先结束或取消 AI 执行。', '查看执行'],
  feedback: ['业务反馈正在发送或结果未明。', '核对回告'],
  release: ['待发布需求须由评审人先退回开发。', '查看发布'],
  dispatch: ['已有下发记录，请按发布流程核对回执或回滚。', '查看发布'],
}
export function WithdrawAction({
  lock,
  visit,
  open,
}: {
  lock?: WithdrawalLock
  visit: (lock: WithdrawalLock) => void
  open: () => void
}) {
  return (
    <div className="rw-tools">
      <button className="link" type="button" disabled={!!lock} onClick={open}>
        <Undo2 size={14} aria-hidden />
        撤回需求
      </button>
      {lock && (
        <p>
          {blocked[lock][0]}{' '}
          <button type="button" className="link" onClick={() => visit(lock)}>
            {blocked[lock][1]}
          </button>
        </p>
      )}
    </div>
  )
}
export function WithdrawnStatus() {
  return (
    <span className="status rw-status">
      <CircleSlash2 size={14} aria-hidden />
      已撤回
    </span>
  )
}
export function WithdrawalNotice({
  stage,
  record,
  restore,
  visit,
}: {
  stage: Stage
  record: Withdrawal
  restore?: () => void
  visit: (id: string) => void
}) {
  return (
    <section className="rw-notice" aria-label="撤回记录">
      <div className="rw-heading">
        <strong>撤回前 · {stagesText[stage]}</strong>
        {restore && (
          <button className="outline small" onClick={restore}>
            <ArchiveRestore size={15} aria-hidden />
            恢复需求
          </button>
        )}
      </div>
      <p className="rw-reason">{record.reason}</p>
      <div className="rw-actor">
        <span>
          {record.actor.name} ·{' '}
          <time dateTime={record.at} title={record.at}>
            {when(record.at)}
          </time>
        </span>
        {record.iteration && (
          <button className="link" onClick={() => visit(record.iteration!.id)}>
            原迭代 · {record.iteration.name}
          </button>
        )}
      </div>
    </section>
  )
}
export function WithdrawalDialog({
  Modal,
  project,
  target,
  stale,
  save,
  close,
  reload,
}: {
  Modal: typeof Dialog
  project: string
  target: Intent
  stale: boolean
  save: (input: Submission, key: string) => Promise<void>
  close: () => void
  reload: () => void
}) {
  const [reason, write] = useState('')
  const [busy, wait] = useState(false)
  const [failed, report] = useState('')
  const [retry, allowRetry] = useState(false)
  const saving = useRef(false)
  const committed = useRef(false)
  const request = useRef<string>(undefined)
  const fields = useFormFocus(failed)
  const { id, version, stage, iteration, withdrawal, pending, recheck } = target
  const restoring = !!withdrawal
  const action = restoring ? '恢复' : '撤回'
  const ready = reason.trim() && !busy && !stale && (!failed || retry)
  function dismiss() {
    if (!saving.current) close()
  }
  async function commit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || saving.current) return
    saving.current = true
    request.current ??= crypto.randomUUID()
    wait(true)
    report('')
    const ref = { id, version, reason: reason.trim() }
    try {
      await save(
        restoring
          ? { ...ref, type: 'requirement.restore' }
          : {
              ...ref,
              type: 'requirement.withdraw',
              iteration: iteration ? { id: iteration.id, version: iteration.version } : null,
            },
        request.current,
      )
      committed.current = true
    } catch (error) {
      allowRetry(error instanceof TypeError)
      report(
        error instanceof TypeError
          ? '连接中断，原样重试或重新核对结果。'
          : error instanceof Error
            ? error.message
            : '提交失败，请重新核对。',
      )
    } finally {
      saving.current = false
      wait(false)
    }
  }
  return (
    <Modal
      title={action + '需求'}
      busy={busy}
      close={dismiss}
      focusAfterClose={() => (committed.current ? false : undefined)}
    >
      <form className="form-frame rw-form" onSubmit={commit}>
        <div className="form-fields" ref={fields}>
          <div className="rw-ref">
            {project} · {id} · v{version}
          </div>
          <strong>{target.title}</strong>
          <div className="rw-effect">
            <p>
              {restoring ? '恢复到' : '停在'}「{stagesText[stage]}」 · {pending} 项未完成任务
            </p>
            <p>
              {restoring
                ? '恢复分工和待办提醒，回到待排期。'
                : iteration
                  ? '从「' + iteration.name + '」移出，立即更新该迭代范围。'
                  : '从在途工作和待办提醒中移出。'}
            </p>
            {!restoring && <DownstreamHint count={target.downstream ?? 0} />}
            {restoring && recheck && <p>送审前需要核验当前版本的构建。</p>}
          </div>
          <p>
            保留来源、任务进度和评审证据。
            {restoring ? '仍需完成后续审批。' : '撤回后可恢复。'}
            不发送业务反馈。
          </p>
          <label>
            {action}原因
            <input
              required
              maxLength={480}
              value={reason}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
              }}
              disabled={busy || stale || !!failed}
              placeholder={restoring ? '说明为什么继续推进' : '说明本次撤回的原因'}
            />
          </label>
          <small>原因保存在动态中，项目成员可见。</small>
          {stale && <p role="alert">工作台信息已过期，请重新核对。</p>}
          {failed && (
            <p role="alert" data-submit-error tabIndex={-1}>
              {failed}
            </p>
          )}
        </div>
        <footer className="actions">
          <button type="button" className="outline" disabled={busy} onClick={dismiss}>
            取消
          </button>
          <span className="grow" />
          {(failed || stale) && (
            <button type="button" className="link" disabled={busy} onClick={reload}>
              重新核对
            </button>
          )}
          <button
            className={'primary' + (restoring ? '' : ' danger')}
            type="submit"
            disabled={!ready}
          >
            {busy ? '提交中…' : retry ? '原样重试' : '确认' + action}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
