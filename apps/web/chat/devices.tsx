import { lazy, memo, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import { bytes, HostError, type Host, type Project, type Turn } from './host.ts'
import { Sheet, date } from './ui.tsx'
import {
  claim,
  grouped,
  leave,
  readScreen,
  ungroup,
  useDevicePoll,
  type Challenge,
  type Device,
  type Listing,
  type Pairing,
  type Screen,
} from './devices-client.ts'
import { deviceAddress, localDeviceHost } from './devices-address.ts'
import './devices.css'

type OwnerProps = { host: Host; project: Project }
const status: Record<Turn['status'], string> = {
  queued: '排队中',
  running: '执行中',
  cancelling: '正在取消',
  cancelled: '已取消',
  failed: '执行失败',
  interrupted: '已中断',
  succeeded: '已完成',
}

function countdown(deadline: number, now: number) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000))
  return Math.floor(seconds / 60) + ' 分 ' + String(seconds % 60).padStart(2, '0') + ' 秒'
}

function Retry({ refresh }: { refresh: () => void }) {
  return (
    <div className="row between wrap">
      <small role="alert">连接中断，恢复后会自动重试。</small>
      <button onClick={refresh}>
        <RefreshCw />
        重试
      </button>
    </div>
  )
}

function Enrollment({
  device,
  code,
  busy,
  remaining,
  update,
}: {
  device: Device
  code?: string
  busy: boolean
  remaining: string
  update: (action: object) => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [value, setValue] = useState('')
  const verification = ungroup(value)
  const pending = device.state === 'pending'
  const issued = device.state === 'issued'
  return (
    <section className="device-record">
      <div className="row">
        <Smartphone aria-hidden />
        <div className="grow">
          <strong>
            <bdi>{device.name || '等待输入配对码'}</bdi>
          </strong>
          <small>
            {issued ? '待认领' : pending ? '待本人核验' : '只读访问中'} · {remaining}
          </small>
        </div>
        <button disabled={busy} className="danger" onClick={() => setConfirm(!confirm)}>
          {confirm ? '取消' : '撤销'}
        </button>
      </div>
      {confirm ? (
        <button
          className="danger device-remove"
          disabled={busy}
          onClick={() => update({ action: 'revoke', id: device.id })}
        >
          确认撤销此设备
        </button>
      ) : issued ? (
        code ? (
          <>
            <output className="device-code" aria-label="配对码">
              {grouped(code)}
            </output>
            <small>在本人另一台设备的登录页选择「使用配对码」。仅显示一次，请勿转发。</small>
          </>
        ) : (
          <small>配对码无法再次显示。需要新码时请撤销后重新添加。</small>
        )
      ) : pending ? (
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && /^[0-9a-f]{8}$/.test(verification)) {
              setValue('')
              update({ action: 'approve', id: device.id, verification })
            }
          }}
        >
          <label>
            输入另一台设备上的 8 位验证码
            <input
              required
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="characters"
              maxLength={12}
              placeholder="XXXX XXXX"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <small>请当面核对两台设备。输错后本次申请立即失效，陌生申请请撤销。</small>
          <button className="primary" disabled={busy || !/^[0-9a-f]{8}$/.test(verification)}>
            <Check />
            确认只读 30 分钟
          </button>
        </form>
      ) : null}
    </section>
  )
}

const SiteQR = lazy(() =>
  import('./devices-qr.tsx').catch(() => ({
    default: () => <small role="status">二维码未能加载，请在本人设备上手动输入下方地址。</small>,
  })),
)

const Address = memo(function Address() {
  const [expanded, set] = useState(false)
  const id = useId()
  const address = deviceAddress(
    location.origin,
    window.isSecureContext && window.self === window.top && location.protocol === 'https:',
  )
  if (!address) return <small>手机需使用双方都能访问且证书有效的 HTTPS 站点。</small>
  return (
    <div className="device-address">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => set(!expanded)}
      >
        <QrCode aria-hidden />
        {expanded ? '收起站点二维码' : '显示站点二维码'}
        <ChevronDown aria-hidden />
      </button>
      <div id={id} hidden={!expanded}>
        {expanded && (
          <>
            <Suspense fallback={<small role="status">正在生成二维码…</small>}>
              <SiteQR address={address} />
            </Suspense>
            <bdi dir="ltr">{address}</bdi>
            <small>
              扫码仅打开登录页。请先核对地址，再点「添加设备」，在本人设备上选择「使用配对码」。
            </small>
          </>
        )}
      </div>
    </div>
  )
})

function Manage({ host, project, close }: OwnerProps & { close: () => void }) {
  const [busy, wait] = useState(false)
  const [warning, warn] = useState('')
  const [notice, notify] = useState('')
  const [challenge, show] = useState<Challenge>()
  const [now, tick] = useState(Date.now)
  const load = useCallback(
    (signal: AbortSignal) => host.devices<Listing>(project.id, undefined, signal),
    [host, project.id],
  )
  const { value, received, error, refresh } = useDevicePoll(load, !busy)
  const current = (value?.now ?? 0) + Math.max(0, now - (received ?? now))
  const devices = value?.devices.filter((d) => d.expiresAt > current)
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (
      challenge &&
      (current >= challenge.expiresAt ||
        value?.devices.some((d) => d.id === challenge.id && d.state !== 'issued'))
    )
      show(undefined)
  }, [value, challenge, current])
  async function update(action: object) {
    if (busy) return
    wait(true)
    warn('')
    notify('')
    try {
      const result = await host.devices<Challenge | { confirmed: boolean } | { id: string }>(
        project.id,
        action,
      )
      if ('code' in result) show(result)
      else if ('confirmed' in result) {
        if (result.confirmed) notify('已确认，另一台设备可以只读浏览。')
        else warn('验证码不符，本次申请已失效。请重新配对。')
      } else {
        if (challenge?.id === result.id) show(undefined)
        notify('已撤销该设备。')
      }
    } catch (e) {
      warn(
        e instanceof HostError && [404, 409].includes(e.status)
          ? '设备状态已变化或已达 5 台上限，请核对列表。'
          : '未能确认操作结果，请先刷新列表再操作。',
      )
    } finally {
      wait(false)
      refresh()
    }
  }
  return (
    <Sheet title="我的设备" busy={busy} close={close}>
      <div className="device-panel">
        <div className="device-project">
          <strong>{project.name}</strong>
          <small>{location.host} · 仅本人设备</small>
        </div>
        <p>另一台设备可浏览本项目近期对话和进度，无法发送消息、审批或操作工具。</p>
        {localDeviceHost(location.hostname) ? (
          <small>当前地址指向本机，手机无法连接。仅可在这台电脑的其他浏览器中配对。</small>
        ) : (
          !busy &&
          !challenge &&
          devices?.every((device) => device.state === 'active') && <Address />
        )}
        <div className="row between">
          <button
            className="primary"
            onClick={() => void update({ action: 'start' })}
            disabled={
              busy ||
              !devices ||
              devices.length >= 5 ||
              devices.some((d) => d.state === 'issued' && d.id === challenge?.id)
            }
          >
            <MonitorSmartphone />
            添加设备
          </button>
          <button aria-label="刷新设备" disabled={busy} onClick={refresh}>
            <RefreshCw />
            刷新
          </button>
        </div>
        {warning && (
          <div className="error" role="alert">
            {warning}
          </div>
        )}
        {notice && <small role="status">{notice}</small>}
        {error !== undefined ? (
          <Retry refresh={refresh} />
        ) : !devices ? (
          <small role="status">正在读取设备…</small>
        ) : !devices.length ? (
          <small>暂无已配对设备</small>
        ) : (
          devices.map((device) => (
            <Enrollment
              key={device.id}
              device={device}
              code={device.id === challenge?.id ? challenge.code : undefined}
              busy={busy}
              remaining={countdown(device.expiresAt, current)}
              update={(action) => void update(action)}
            />
          ))
        )}
      </div>
    </Sheet>
  )
}

export function DevicePanel(props: OwnerProps) {
  const [open, set] = useState(false)
  return (
    <>
      <button
        className="device-trigger"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => set(true)}
      >
        <MonitorSmartphone />
        我的设备
      </button>
      {open && <Manage {...props} close={() => set(false)} />}
    </>
  )
}

function Transcript({ screen, select }: { screen: Screen; select: (id: string) => void }) {
  if (screen.detail)
    return (
      <>
        <div className="row">
          <button onClick={() => select('')}>
            <ArrowLeft />
            返回
          </button>
          <strong className="grow">{screen.detail.title}</strong>
        </div>
        <small>仅显示最近 20 条消息的文本</small>
        {!screen.detail.turns.length && <small>暂无消息</small>}
        {screen.detail.turns.map((t) => (
          <section className="device-record" key={t.seq}>
            <small>
              #{t.seq} · {status[t.status]} · {date(t.updatedAt)}
            </small>
            <div className="device-prompt">{t.text}</div>
            {t.answer && <div className="device-answer">{t.answer}</div>}
          </section>
        ))}
      </>
    )
  return (
    <>
      <small>最近对话 · 最多 100 个</small>
      {!screen.sessions?.length && <small>暂无可浏览的对话</small>}
      {screen.sessions?.map((s) => (
        <button key={s.id} className="device-session" onClick={() => select(s.id)}>
          <span className="grow">
            <strong>{s.title}</strong>
            <small>
              {s.active
                ? '执行中'
                : s.paused
                  ? '暂停中'
                  : s.queued
                    ? '排队中'
                    : s.turnCount + ' 条消息'}{' '}
              · {date(s.updatedAt)}
            </small>
          </span>
          <ChevronRight />
        </button>
      ))}
    </>
  )
}

type Grant = Pairing & { deadline: number }
function Watch({ grant, end }: { grant: Grant; end: (message?: string) => void }) {
  const [id, select] = useState('')
  const [deadline, setDeadline] = useState(grant.deadline)
  const [now, tick] = useState(Date.now)
  const [warning, warn] = useState('')
  const load = useCallback(
    (signal: AbortSignal) => readScreen(grant.token, id, signal),
    [grant.token, id],
  )
  const { value, error, received, refresh } = useDevicePoll(load, true, true)
  const view = value?.view
  const heading = useRef<HTMLElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [view?.state, id])
  useEffect(() => {
    if (view && received) setDeadline(received + view.expiresAt - view.now)
  }, [view, received])
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (now >= deadline || error === 401 || error === 403)
      end('设备授权已撤销或已过期，请重新配对。')
    else if (error === 404 && id) {
      select('')
      warn('对话已归档或不可用。')
    }
  }, [deadline, now, error, id, end])
  if (now >= deadline || error === 401 || error === 403) return null
  return (
    <div className="device-panel">
      <div className="row between wrap">
        <small className="row">
          <ShieldCheck />
          {view?.state === 'active' ? '只读浏览' : '设备核验'} · {countdown(deadline, now)}
        </small>
        <button className="danger" onClick={() => end()}>
          退出设备
        </button>
      </div>
      {error !== undefined ? (
        <Retry refresh={refresh} />
      ) : !view ? (
        <small role="status">正在核对设备…</small>
      ) : view.state === 'pending' ? (
        <>
          <strong tabIndex={-1} ref={heading}>
            等待本人确认
          </strong>
          <output className="device-code" aria-label="验证码">
            {grouped(grant.verification)}
          </output>
          <p>在原设备的「我的设备」里输入此验证码。请勿向他人提供验证码。</p>
        </>
      ) : (
        <div className="device-feed">
          <strong tabIndex={-1} ref={heading}>
            {view.project.name}
          </strong>
          {warning && <small role="status">{warning}</small>}
          <Transcript
            screen={value}
            select={(next) => {
              warn('')
              select(next)
            }}
          />
        </div>
      )}
      <small>关闭或刷新此页将结束本次浏览，需重新配对。</small>
    </div>
  )
}

function Connect({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [grant, show] = useState<Grant>()
  const token = useRef('')
  const end = useCallback((message = '') => {
    if (token.current) leave(token.current)
    token.current = ''
    show(undefined)
    warn(message)
  }, [])
  useEffect(() => {
    const hide = () => end()
    window.addEventListener('pagehide', hide)
    return () => {
      window.removeEventListener('pagehide', hide)
      if (token.current) leave(token.current)
    }
  }, [end])
  const clean = ungroup(code)
  async function submit() {
    if (busy) return
    if (!name.trim() || bytes(name.trim()) > 64) {
      warn('请填写设备名称，最长 64 字节。')
      return
    }
    if (!/^[0-9a-f]{20}$/.test(clean)) {
      warn('请输入完整的 20 位配对码。')
      return
    }
    wait(true)
    warn('')
    const sent = Date.now()
    try {
      const result = await claim(name.trim(), clean)
      token.current = result.token
      setName('')
      setCode('')
      show({ ...result, deadline: sent + result.expiresAt - result.now })
    } catch (e) {
      warn(
        e instanceof HostError && [400, 401].includes(e.status)
          ? '请核对设备名和配对码。配对码只能使用一次，3 分钟内有效。'
          : '连接失败，请在原设备上核对申请状态。',
      )
    } finally {
      wait(false)
    }
  }
  return (
    <Sheet title={grant ? '本人设备' : '配对当前设备'} close={close} busy={busy} error={error}>
      {grant ? (
        <Watch grant={grant} end={end} />
      ) : (
        <form
          className="device-panel"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <small>
            在本人已登录的设备上打开「设置 · 我的设备 · 添加设备」。确认两端地址均为 {location.host}
            。
          </small>
          <label>
            设备名称
            <input
              autoComplete="off"
              required
              autoFocus
              placeholder={
                localDeviceHost(location.hostname) ? '例如 本机备用浏览器' : '例如 我的手机'
              }
              maxLength={64}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            20 位配对码
            <input
              autoComplete="off"
              required
              placeholder="输入原设备上的配对码"
              spellCheck={false}
              autoCapitalize="characters"
              maxLength={30}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <button className="primary" disabled={busy}>
            {busy ? '正在配对…' : '申请只读访问'}
          </button>
        </form>
      )}
    </Sheet>
  )
}

export function DeviceEntry({ disabled }: { disabled: boolean }) {
  const [open, set] = useState(false)
  return (
    <>
      <button
        className="device-entry"
        aria-haspopup="dialog"
        aria-expanded={open}
        type="button"
        onClick={() => set(true)}
        disabled={disabled}
      >
        <Smartphone />
        使用配对码
      </button>
      {open && <Connect close={() => set(false)} />}
    </>
  )
}
