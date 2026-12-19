import { useRef, useState, type ComponentType, type FormEvent, type ReactNode } from 'react'
import { Check, Copy, KeyRound, Search, ShieldCheck, UserPlus, UsersRound } from 'lucide-react'
import { Brand } from './brand.tsx'
import './members.css'

const roleNames = {
  admin: '管理员',
  product: '产品负责人',
  developer: '开发人员',
  reviewer: '评审人员',
  operator: '运维人员',
  viewer: '观察者',
}
type Role = keyof typeof roleNames
const states = { active: '可用', pending: '待加入', expired: '已过期', disabled: '已停用' }
type Person = {
  id: string
  name: string
  roles: Role[]
  source: 'config' | 'enterprise' | 'local'
  version: number
  state: keyof typeof states
  expires?: string
}
type Result = { code?: string; expires?: string }
type Action = 'invite' | 'roles' | 'reset' | 'disable'
type Intent = { request: string; action: Action; name: string; roles: Role[]; member?: Person }
type Dialog = ComponentType<{
  title: string
  close: () => void
  busy?: boolean
  children: ReactNode
}>
const actions = { invite: '邀请成员', roles: '调整权限', reset: '重发邀请', disable: '停用成员' }
const help = {
  product: '整理收件、澄清和确认范围',
  developer: '设计、拆解、编码和送审',
  reviewer: '评审、验收和发布审批',
  operator: '下发发布、核查环境和恢复',
  viewer: '仅查看项目及个人关注',
}
const choices = Object.keys(help) as (keyof typeof help)[]
const origins = { config: '实例配置', enterprise: '企业单点登录', local: '项目邀请' }

function SecretLine({ title, value }: { title: string; value: string }) {
  const [status, set] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="member-secret">
      <label>
        {title}
        <input
          readOnly
          autoComplete="off"
          autoFocus
          ref={input}
          onFocus={(e) => e.target.select()}
          value={value}
        />
      </label>
      <button
        type="button"
        className="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            set('已复制')
          } catch {
            input.current?.focus()
            input.current?.select()
            set('已选中，请手动复制')
          }
        }}
      >
        {status === '已复制' ? <Check size={15} /> : <Copy size={15} />}复制{title}
      </button>
      <span role="status">{status}</span>
    </div>
  )
}
export function Redeem({
  claim,
  enter,
  back,
}: {
  claim: (code: string) => Promise<string>
  enter: (key: string) => Promise<void>
  back: () => void
}) {
  const [secret, show] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const lock = useRef(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (lock.current) return
    lock.current = true
    wait(true)
    fail('')
    try {
      if (secret) await enter(secret)
      else show(await claim(String(new FormData(e.currentTarget).get('code') ?? '').trim()))
    } catch (err) {
      fail(err instanceof Error ? err.message : '领取失败，请稍后重试')
    } finally {
      lock.current = false
      wait(false)
    }
  }
  return (
    <form onSubmit={submit}>
      <div className="brand">
        <Brand />
      </div>
      <div className="member-kicker">
        <KeyRound size={17} /> 项目邀请
      </div>
      <h1>{secret ? '保存个人密钥' : '使用邀请码'}</h1>
      {secret ? (
        <>
          <p>密钥仅展示一次。请保存在密码管理器中，以后用它登录。</p>
          <SecretLine title="个人密钥" value={secret} />
        </>
      ) : (
        <>
          <p>输入管理员私下交给你的单次邀请码。</p>
          <label>
            邀请码
            <input
              type="password"
              name="code"
              maxLength={128}
              required
              autoFocus
              autoComplete="off"
            />
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="primary">
        {busy ? '请稍候…' : secret ? '已保存，进入项目' : '领取个人密钥'}
      </button>
      {!secret && (
        <button disabled={busy} className="link" type="button" onClick={back}>
          返回登录
        </button>
      )}
    </form>
  )
}

export function DirectoryView({
  items,
  enabled,
  handover,
  hint,
  submit,
  Modal,
}: {
  items: Person[]
  handover?: (member: Person) => ReactNode
  enabled: boolean
  hint?: string
  submit: (intent: Intent) => Promise<Result>
  Modal: Dialog
}) {
  const [q, search] = useState(''),
    [state, filter] = useState('all')
  const [intent, open] = useState<Intent>(),
    [result, reveal] = useState<Result>()
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  const lock = useRef(false)
  const visible = items.filter(
    (m) =>
      (state === 'all' || m.state === state) &&
      [m.id, m.name, ...m.roles.map((role) => roleNames[role])]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  )
  const pending = items.filter((m) => m.state === 'pending').length
  const close = () => {
    if (!lock.current) {
      open(undefined)
      reveal(undefined)
      fail('')
    }
  }
  const edit = (action: Action, member?: Person) =>
    open({
      request: crypto.randomUUID(),
      action,
      name: member?.name ?? '',
      roles: member?.roles ?? ['viewer'],
      member,
    })
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!intent || lock.current) return
    lock.current = true
    wait(true)
    fail('')
    try {
      const data = await submit({ ...intent, name: intent.name.trim() })
      if (data.code) reveal(data)
      else open(undefined)
    } catch (err) {
      fail(err instanceof Error ? err.message : '提交失败，请重试')
    } finally {
      lock.current = false
      wait(false)
    }
  }
  return (
    <section className="directory" aria-label="项目成员">
      <div className="dir-head">
        <span>
          <UsersRound size={16} />
          {items.filter((m) => m.state === 'active').length} 位可用成员 · {pending} 位待加入
        </span>
        {enabled && (
          <button className="primary" onClick={() => edit('invite')}>
            <UserPlus size={16} />
            邀请成员
          </button>
        )}
      </div>
      {hint && <p className="dir-hint">{hint}</p>}
      <div className="dir-filters">
        <label>
          <Search size={15} />
          <input
            type="search"
            aria-label="搜索成员"
            placeholder="搜索姓名、编号或角色"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label="成员状态" value={state} onChange={(e) => filter(e.target.value)}>
          <option value="all">全部状态</option>
          {Object.entries(states).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {!visible.length && (
        <div className="dir-empty">
          <p>没有匹配的成员</p>
          <button
            className="link"
            onClick={() => {
              search('')
              filter('all')
            }}
          >
            清除筛选
          </button>
        </div>
      )}
      {visible.map((person) => (
        <article key={person.id} className="dir-person" aria-label={person.name}>
          <div className="dir-id">
            <span aria-hidden="true">{[...person.name][0]}</span>
            <div>
              <strong>{person.name}</strong>
              <small title={person.id}>
                {origins[person.source]} · {person.id}
              </small>
            </div>
          </div>
          <div className="dir-roles">
            {person.roles.map((r) => (
              <span key={r}>{roleNames[r]}</span>
            ))}
          </div>
          <span className={'dir-state ' + person.state}>{states[person.state]}</span>
          <div className="dir-actions">
            {handover?.(person)}
            {person.source === 'local' && enabled ? (
              <>
                <button
                  className="outline"
                  onClick={() => edit(person.state === 'active' ? 'roles' : 'reset', person)}
                >
                  {person.state === 'active' ? '管理权限' : '重发邀请'}
                </button>
                {person.state !== 'disabled' && (
                  <button className="link" onClick={() => edit('disable', person)}>
                    停用
                  </button>
                )}
              </>
            ) : (
              <small>
                <ShieldCheck size={14} />
                只读
              </small>
            )}
          </div>
        </article>
      ))}
      {intent && (
        <Modal busy={busy} close={close} title={result ? '邀请已生成' : actions[intent.action]}>
          {result?.code ? (
            <section className="dir-form">
              <p>
                将邀请码私下交给 <strong>{intent.name}</strong>
                ，由本人在登录页使用。关闭后无法再次查看。
              </p>
              <SecretLine title="邀请码" value={result.code} />
              <p>
                仅可使用一次，
                {result.expires
                  ? new Date(result.expires).toLocaleString('zh-CN')
                  : '24 小时后'}{' '}
                失效。
              </p>
              <div className="actions">
                <button className="primary" onClick={close}>
                  完成
                </button>
              </div>
            </section>
          ) : (
            <form className="dir-form" onSubmit={save}>
              {intent.action === 'invite' ? (
                <label>
                  成员姓名
                  <input
                    name="name"
                    required
                    maxLength={64}
                    value={intent.name}
                    onChange={(e) => open({ ...intent, name: e.target.value })}
                  />
                </label>
              ) : (
                <div>
                  <strong>{intent.name}</strong>
                  <small className="dir-code">{intent.member?.id}</small>
                </div>
              )}
              {intent.action !== 'disable' && (
                <fieldset>
                  <legend>项目角色 · 可多选</legend>
                  {choices.map((r) => (
                    <label key={r}>
                      <input
                        type="checkbox"
                        checked={intent.roles.includes(r)}
                        onChange={(e) =>
                          open({
                            ...intent,
                            roles: e.target.checked
                              ? [...intent.roles, r]
                              : intent.roles.filter((x) => x !== r),
                          })
                        }
                      />
                      <span>{roleNames[r]}</span>
                      <small>{help[r]}</small>
                    </label>
                  ))}
                </fieldset>
              )}
              <p className="dir-hint">
                {intent.action === 'invite'
                  ? '成员可阅读本项目收件和执行记录。请按需授予权限。'
                  : intent.action === 'disable'
                    ? '立即停用账号并撤销密钥和会话。历史记录和原分工会保留，请及时交接未完成工作。'
                    : intent.action === 'reset'
                      ? '旧密钥、邀请码和会话会立即失效。由本人使用新邀请码领取密钥。'
                      : '保存后旧会话失效，成员需重新登录。'}
              </p>
              {error && <p role="alert">{error}</p>}
              <div className="actions">
                <button type="button" className="outline" disabled={busy} onClick={close}>
                  取消
                </button>
                {intent.action === 'roles' && (
                  <button
                    type="button"
                    className="outline"
                    disabled={busy}
                    onClick={() => {
                      fail('')
                      open({ ...intent, action: 'reset' })
                    }}
                  >
                    重发邀请
                  </button>
                )}
                <button
                  className={'primary' + (intent.action === 'disable' ? ' dir-danger' : '')}
                  disabled={busy || !intent.name.trim() || !intent.roles.length}
                >
                  {busy
                    ? '提交中…'
                    : intent.action === 'disable'
                      ? '确认停用'
                      : intent.action === 'roles'
                        ? '保存权限'
                        : '生成邀请码'}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </section>
  )
}
