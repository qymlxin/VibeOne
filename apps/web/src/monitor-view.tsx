import { useState, useRef, type ComponentType, type FormEvent, type ReactNode } from 'react'
import { Radio, Pause, Play, ArrowLeft, ArrowUpRight } from 'lucide-react'
import './monitor-view.css'
import type { MonitorViewData as Data } from '../../../packages/contracts/monitor.ts'
type Props = {
  name: string
  data: Data
  Modal: ComponentType<{ title: string; close: () => void; busy?: boolean; children: ReactNode }>
  act?: (
    input: { minutes: 15 | 30 | 60 | 120 | 480; reason: string } | undefined,
    key: string,
  ) => Promise<void>
  visit: () => void
}
const names = { healthy: '健康', unhealthy: '异常', unknown: '未知' }
function date(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}
function caption(d: Data) {
  const last = d.samples.at(-1)
  if (d.hold) return '恢复后待启用'
  if (d.until) return '维护中'
  if (d.late) return '巡检延迟'
  if (!last || !d.streak) return d.incident ? '事件待恢复' : '等待首次巡检'
  const n = names[last.status]
  if (d.incident)
    return last.status === 'healthy'
      ? '恢复中 ' + d.streak + '/' + d.recoveries
      : '事件处理中 · ' + n
  return last.status === 'healthy' ? n : n + ' ' + d.streak + '/' + d.failures
}
function Strip({ data: d }: { data: Data }) {
  const slots = Array.from({ length: 24 }, (_, i) => d.samples[i + d.samples.length - 24])
  return (
    <span className="monitor-bars" aria-hidden="true">
      {slots.map((sample, i) => (
        <i
          key={i}
          className={sample?.status}
          title={
            sample
              ? date(sample.at) + ' · ' + names[sample.status] + ' · ' + sample.latencyMs + ' ms'
              : undefined
          }
        />
      ))}
    </span>
  )
}
export function MonitorNote({ managed }: { managed: boolean }) {
  return (
    <p className="text warn">
      {managed
        ? '等待定时巡检确认持续恢复，维护暂停不会关闭事件。'
        : '巡检规则已停用或调整，请核实服务状态后手动解决。'}
    </p>
  )
}
export function MonitorView({ data: d, name, Modal, act, visit }: Props) {
  const [open, show] = useState(false)
  const [edit, form] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [minutes, duration] = useState('30')
  const [reason, explain] = useState('')
  const expected = useRef('')
  const target = d.fingerprint + '/' + d.control
  const key = useRef('')
  const warning = useRef<HTMLParagraphElement>(null)
  function close() {
    show(false)
    form(false)
    fail('')
    explain('')
    duration('30')
    key.current = ''
  }
  const paused = !!d.hold || !!d.until
  const latest = d.samples.at(-1)
  const pace =
    d.interval % 60 === 0 ? '每 ' + d.interval / 60 + ' 分钟' : '每 ' + d.interval + ' 秒'
  const label = caption(d)
  function errorMessage(text: string) {
    fail(text)
    requestAnimationFrame(() => warning.current?.focus())
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!act || busy) return
    if (!edit) {
      expected.current = target
      form(true)
      return
    }
    if (expected.current !== target) {
      errorMessage('维护状态已变化，请返回并重新确认。')
      return
    }
    if (!paused && !reason.trim()) {
      errorMessage('请说明维护原因。')
      return
    }
    wait(true)
    fail('')
    try {
      key.current ||= crypto.randomUUID()
      await act(
        paused
          ? undefined
          : { minutes: Number(minutes) as 15 | 30 | 60 | 120 | 480, reason: reason.trim() },
        key.current,
      )
      close()
    } catch (err) {
      errorMessage(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : '操作未完成，请刷新后核对。',
      )
    } finally {
      wait(false)
    }
  }
  const tone = paused ? 'held' : d.late ? 'unknown' : d.incident ? 'unhealthy' : latest?.status
  return (
    <>
      <div className="monitor-band">
        <span>
          <Radio size={14} aria-hidden /> 定时巡检
        </span>
        <Strip data={d} />
        <strong className={tone}>{label}</strong>
        <button
          type="button"
          className="link"
          onClick={() => show(true)}
          aria-label={name + ' · 巡检详情'}
        >
          巡检详情
        </button>
      </div>
      {open && (
        <Modal title="巡检详情" close={close} busy={busy}>
          <form className="form-frame monitor-panel" onSubmit={submit}>
            <div className="form-fields">
              <fieldset disabled={busy}>
                <div className="monitor-heading">
                  <strong>{name}</strong>
                  <span className={tone}>{label}</span>
                </div>
                <Strip data={d} />
                {edit ? (
                  paused ? (
                    <div className="monitor-explain" tabIndex={-1} ref={(node) => node?.focus()}>
                      <h3>恢复巡检</h3>
                      <p>确认资源、权限和环境仍适用。恢复后将重新计数，尚未解决的事件会保留。</p>
                    </div>
                  ) : (
                    <>
                      <label>
                        暂停时长
                        <select
                          value={minutes}
                          onChange={(e) => {
                            duration(e.target.value)
                            key.current = ''
                          }}
                          autoFocus
                        >
                          <option value="15">15 分钟</option>
                          <option value="30">30 分钟</option>
                          <option value="60">1 小时</option>
                          <option value="120">2 小时</option>
                          <option value="480">8 小时</option>
                        </select>
                      </label>
                      <label>
                        维护原因
                        <textarea
                          required
                          maxLength={240}
                          value={reason}
                          onChange={(e) => {
                            explain(e.target.value)
                            key.current = ''
                          }}
                          placeholder="例如，数据库升级"
                        />
                      </label>
                      <p>暂停会中断连续计数。现有事件保持打开，到期后自动恢复巡检。</p>
                    </>
                  )
                ) : (
                  <>
                    <p>
                      {pace} · {d.severity === 'critical' ? '严重' : '警告'} · 连续 {d.failures}{' '}
                      次未通过触发，连续 {d.recoveries} 次健康恢复。
                    </p>
                    {d.hold ? (
                      <p className="warn">备份已恢复，请由运维核对目标后重新启用。</p>
                    ) : d.until ? (
                      <p>
                        暂停至 {date(d.until)} · {d.actor} · {d.reason}
                      </p>
                    ) : (
                      <p>
                        下次巡检 {date(d.due)}
                        {d.late ? ' · 请核对服务和连接状态。' : ''}
                      </p>
                    )}
                    {d.incident && (
                      <button
                        className="link"
                        type="button"
                        onClick={() => {
                          close()
                          visit()
                        }}
                      >
                        查看运维事件 <ArrowUpRight size={14} />
                      </button>
                    )}
                    <h3>最近 {d.samples.length} 次巡检</h3>
                    <p>{d.summary ?? '暂无巡检结果。'}</p>
                    <ul>
                      {[...d.samples].reverse().map((s, i) => (
                        <li key={i}>
                          <time dateTime={s.at}>{date(s.at)}</time>
                          <span className={s.status}>{names[s.status]}</span>
                          <span>{s.latencyMs} ms</span>
                        </li>
                      ))}
                    </ul>
                    <p>未知结果计为未通过。发布验收需要另外执行检查。</p>
                  </>
                )}
                {error && (
                  <p className="error" role="alert" ref={warning} tabIndex={-1}>
                    {error}
                  </p>
                )}
              </fieldset>
            </div>
            <div className="actions">
              {edit ? (
                <button
                  disabled={busy}
                  type="button"
                  className="outline"
                  onClick={() => {
                    form(false)
                    fail('')
                    key.current = ''
                  }}
                >
                  <ArrowLeft size={15} />
                  返回
                </button>
              ) : (
                <button type="button" className="outline" onClick={close}>
                  关闭
                </button>
              )}
              {act && (
                <button className={edit ? 'primary' : 'outline'} disabled={busy} type="submit">
                  {paused ? <Play size={14} /> : <Pause size={14} />}
                  {busy
                    ? '提交中…'
                    : edit
                      ? paused
                        ? '确认恢复'
                        : '确认暂停'
                      : paused
                        ? '恢复巡检'
                        : '暂停巡检'}
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
