import { useRef, useState, type FormEvent } from 'react'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import {
  workloadReasonLimit,
  maxReference,
  type CapacityChange,
  type WorkloadMember,
} from '../../packages/contracts/workload.ts'

export type Heading = { id: string; name: string; version: number }
export type Commit = (command: CapacityChange, key: string) => Promise<void>
export function WorkloadLimit({
  plan,
  stamp,
  member,
  stale,
  changed,
  busy,
  setBusy,
  commit,
  back,
  reload,
}: {
  plan: Heading
  stamp: string
  member: WorkloadMember
  stale: boolean
  changed: boolean
  busy: boolean
  setBusy: (value: boolean) => void
  commit: Commit
  back: () => void
  reload: () => void
}) {
  const [input, type] = useState(String(member.limit ?? ''))
  const [removing, remove] = useState(!member.eligible)
  const [reason, write] = useState('')
  const [error, fail] = useState('')
  const [lost, mark] = useState(false)
  const fields = useFormFocus(error)
  const key = useRef<string>(undefined)
  const working = useRef(false)
  const value =
    /^(0|[1-9][0-9]{0,4})$/.test(input) && Number(input) <= maxReference ? Number(input) : undefined
  const invalid = input !== '' && !removing && value === undefined
  const limit = removing ? null : value
  const outdated = stale || (!error && !busy && changed)
  const locked = !!error || busy || outdated
  const valid =
    !busy &&
    !outdated &&
    (!error || lost) &&
    limit !== undefined &&
    limit !== (member.limit ?? null) &&
    !!reason.trim()
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || limit === undefined || working.current) return
    working.current = true
    setBusy(true)
    fail('')
    key.current ??= crypto.randomUUID()
    try {
      await commit(
        {
          type: 'iteration.capacity',
          id: plan.id,
          version: plan.version,
          stamp,
          owner: member.id,
          limit,
          reason: reason.trim(),
        },
        key.current,
      )
    } catch (e) {
      mark(e instanceof TypeError)
      fail(
        e instanceof TypeError
          ? '连接中断，请原样重试或重新核对。'
          : e instanceof Error
            ? e.message
            : '保存失败，请重新核对。',
      )
    } finally {
      working.current = false
      setBusy(false)
    }
  }
  return (
    <form className="form-frame wl-limit" onSubmit={submit}>
      <div ref={fields} className="form-fields">
        <div className="wl-plan">
          {plan.name} · v{plan.version}
        </div>
        <div className="wl-preview">
          <div className="wl-id">
            <strong>{member.name}</strong>
            <code>{member.id}</code>
          </div>
          <div>
            未完成 {member.open} 项 ·{' '}
            {member.limit === undefined ? '未设上限' : '原上限 ' + member.limit + ' 项'}
          </div>
        </div>
        {member.eligible ? (
          <label>
            本期未完成任务数参考上限
            <input
              autoFocus
              disabled={locked || removing}
              type="text"
              inputMode="numeric"
              value={input}
              aria-invalid={invalid}
              aria-describedby="wl-rule"
              placeholder={'0 至 ' + maxReference}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
              }}
            />
          </label>
        ) : (
          <p>该成员已离开项目或失去任务权限，仅可清除原有上限。</p>
        )}
        <p className={invalid ? 'wl-danger' : 'wl-muted'} id="wl-rule" aria-live="polite">
          {invalid
            ? '请填写 0 至 ' + maxReference + ' 的整数。'
            : removing
              ? '清除后暂停比较。'
              : limit !== null && limit !== undefined && member.open > limit
                ? '按当前分工将超出 ' + (member.open - limit) + ' 项。'
                : '0 表示本期暂不安排任务。'}
        </p>
        {member.eligible && member.limit !== undefined && (
          <label className="wl-check">
            <input
              type="checkbox"
              disabled={locked}
              checked={removing}
              onChange={(e) => remove(e.target.checked)}
            />
            清除上限
          </label>
        )}
        <label>
          调整原因
          <input
            autoFocus={!member.eligible}
            required
            type="text"
            maxLength={workloadReasonLimit}
            value={reason}
            placeholder="只写业务安排，避免个人隐私"
            disabled={locked}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
            }}
          />
        </label>
        <p className="wl-muted">原因记入项目审计。上限仅提醒，不限制分派或 AI 调用。</p>
        {outdated && (
          <p className="wl-danger" role="alert">
            分工已变化，请重新核对。
          </p>
        )}
        {error && (
          <p data-submit-error tabIndex={-1} role="alert" className="wl-danger">
            {error}
          </p>
        )}
      </div>
      <footer className="actions">
        <button type="button" disabled={busy} className="outline" onClick={back}>
          返回
        </button>
        <span className="grow" />
        {(error || outdated) && (
          <button type="button" disabled={busy} className="link" onClick={reload}>
            重新核对
          </button>
        )}
        <button className="primary" type="submit" disabled={!valid}>
          {busy ? '保存中…' : lost ? '原样重试' : removing ? '确认清除' : '保存上限'}
        </button>
      </footer>
    </form>
  )
}
