import { useState, useRef, type FormEvent } from 'react'
import { ArrowRight, Download, KeyRound, Info } from 'lucide-react'
import type { DirectoryMember } from '../../packages/contracts/members.ts'
import { permissionText } from '../../apps/web/src/labels.ts'
import { downloadJson } from '../../apps/web/src/download.ts'
import {
  identityPlan,
  actions,
  actionName,
  type IdentityPlan,
  type IdentityAction,
} from '../../packages/contracts/identity-plan.ts'
import './identity.css'
const intro: Record<IdentityAction, string> = {
  connect: '为已有的实例账号启用企业单点登录。先试一个账号，保留其他管理员的登录方式。',
  bind: '给更多实例账号开通现有的企业登录。旧个人密钥将失效。',
  restore: '为已绑定的账号生成新个人密钥。最后一个绑定解除后，实例停止使用企业登录。',
  rotate:
    '保留现有签发方、客户端与账号绑定。在部署主机上交付新客户端密钥，影响本实例所有企业登录。',
}
const errors: Record<string, string> = {
  issuer: '请填写身份服务提供的完整 HTTPS 签发方地址，不含发现文档路径。',
  origin: '请填写工作台的正式 HTTPS 地址，不含路径。',
  name: '请填写登录名称，最多 48 个字符。',
  clientId: '请核对客户端 ID，不要填写密钥。',
  accounts: '请选择 1 至 200 个可用的实例账号。',
}
export function IdentityView({
  project,
  items,
  stale = false,
  origin,
  close,
  serving = false,
}: {
  project: string
  items: DirectoryMember[]
  stale?: boolean
  origin: string
  close: () => void
  serving?: boolean
}) {
  const [action, setAction] = useState<IdentityAction>(serving ? 'bind' : 'connect')
  const [accounts, choose] = useState<string[]>([])
  const [fields, set] = useState({
    name: '',
    issuer: '',
    origin: origin.startsWith('https://') ? origin : '',
    clientId: '',
    method: 'client_secret_basic',
  })
  const [review, preview] = useState<IdentityPlan>()
  const top = useRef<HTMLDivElement>(null)
  const [error, fail] = useState('')
  const [agreed, agree] = useState(false),
    [saved, notify] = useState(false)
  const restore = action === 'restore',
    rotate = action === 'rotate',
    first = action === 'connect'
  const available = items.filter(
    (m) => m.source === (restore ? 'enterprise' : 'config') && m.state === 'active',
  )
  const missing = !rotate && accounts.some((id) => !available.some((m) => m.id === id))
  const blocked = stale || missing
  const required = first || action === 'bind'
  function next(e: FormEvent) {
    e.preventDefault()
    if (blocked) return
    const parsed = identityPlan.safeParse({
      format: 1,
      project,
      action,
      ...(rotate ? {} : { accounts }),
      ...(first ? { ...fields, origin: fields.origin.replace(/\/$/, '') } : {}),
    })
    if (!parsed.success) {
      fail(errors[String(parsed.error.issues[0]?.path[0])] ?? '请检查接入字段。')
      return
    }
    fail('')
    agree(false)
    preview(parsed.data)
    top.current?.focus()
  }
  function save() {
    if (!review || !agreed || blocked) return
    try {
      downloadJson(
        new TextEncoder().encode(JSON.stringify(review, null, 2) + '\n'),
        project + '.identity.json',
      )
      fail('')
      notify(true)
    } catch {
      fail('下载失败，请重试。')
    }
  }
  function field(
    key: 'name' | 'issuer' | 'origin' | 'clientId',
    title: string,
    placeholder: string,
  ) {
    return (
      <label>
        {title}
        <input
          name={key}
          autoComplete="off"
          spellCheck={false}
          value={fields[key]}
          onChange={(e) => set({ ...fields, [key]: e.target.value })}
          placeholder={placeholder}
        />
      </label>
    )
  }
  const selected = available.filter((m) => accounts.includes(m.id))
  return (
    <div className="identity-editor">
      <div className="identity-top" tabIndex={-1} ref={top}>
        <span>项目 {project}</span>
        <b>{review ? '2 / 2 核对交接' : '1 / 2 准备方案'}</b>
      </div>
      {review ? (
        <div>
          <h3>{actionName[review.action]}</h3>
          {review.action === 'connect' && (
            <dl>
              {Object.entries({
                登录名称: review.name,
                签发方: review.issuer,
                '客户端 ID': review.clientId,
                认证方式: review.method,
                注册回调地址: review.origin + '/api/oidc/callback',
              }).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {!rotate && (
            <>
              <h3>影响账号 · {selected.length}</h3>
              <div className="identity-list">
                {selected.map((m) => (
                  <div key={m.id}>
                    {m.name} · <code>{m.id}</code>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="identity-callout">
            <b>在部署主机核对</b>
            {required && (
              <p>
                为选中的账号准备私有映射文件。每行填写「账号编号=sub」，使用该客户端签发的标识。禁止按邮箱匹配。
              </p>
            )}
            {(first || rotate) && <p>使用私有文件单独交付客户端密钥。</p>}
            {restore && <p>将生成新个人密钥，旧密钥不会恢复。请分别安全交付。</p>}
            <p>用 identity plan 查看跨项目角色与备用管理员，再停服确认。下载不会改动线上设置。</p>
          </div>
          <label className="identity-check">
            <input type="checkbox" checked={agreed} onChange={(e) => agree(e.target.checked)} />
            <span>我已核对账号，了解此操作会影响同一企业实例的其他项目。</span>
          </label>
        </div>
      ) : (
        <form id="identity-request" autoComplete="off" noValidate onSubmit={next}>
          <label>
            操作
            <select
              value={action}
              onChange={(e) => {
                setAction(e.target.value as IdentityAction)
                choose([])
                fail('')
              }}
            >
              {actions.map((k) => (
                <option value={k} key={k}>
                  {actionName[k]}
                </option>
              ))}
            </select>
          </label>
          <div className="identity-callout">
            <Info size={15} aria-hidden /> {intro[action]}
          </div>
          {first && (
            <>
              <div className="identity-fields">
                {field('name', '登录名称', '公司统一身份')}
                {field('clientId', '客户端 ID', 'vibeone')}
              </div>
              {field('issuer', '签发方地址', 'https://id.example.org/realms/team')}
              {field('origin', '工作台地址', 'https://delivery.example.org')}
              <label>
                客户端认证
                <select
                  value={fields.method}
                  onChange={(e) => set({ ...fields, method: e.target.value })}
                >
                  <option value="client_secret_basic">client_secret_basic</option>
                  <option value="client_secret_post">client_secret_post</option>
                </select>
              </label>
            </>
          )}
          {!rotate && (
            <fieldset>
              <legend>实例账号 · 已选 {accounts.length}</legend>
              {available.length ? (
                <div className="identity-list">
                  {available.map((m) => (
                    <label key={m.id} className="identity-check">
                      <input
                        type="checkbox"
                        checked={accounts.includes(m.id)}
                        onChange={(e) =>
                          choose(
                            e.target.checked
                              ? [...accounts, m.id]
                              : accounts.filter((id) => id !== m.id),
                          )
                        }
                      />
                      <span>
                        <b>{m.name}</b> · <code>{m.id}</code>
                        <small>{m.roles.map((r) => permissionText[r]).join('、')}</small>
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p>当前项目没有可用于此操作的实例账号。</p>
              )}
              <small>仅处理配置中的账号，保留各项目现有权限。项目邀请不参与绑定。</small>
            </fieldset>
          )}
          <div className="identity-callout">
            <KeyRound size={14} aria-hidden /> 仅在本页准备方案。不要填写客户端密钥、员工 sub
            或访问令牌。
          </div>
        </form>
      )}
      {(blocked || error) && (
        <p role="alert">{blocked ? '成员列表已变化或过期。请关闭后重新打开。' : error}</p>
      )}
      {saved && !blocked && <p role="status">已请求下载。仅将方案交给获授权的部署人员。</p>}
      <footer>
        <button
          className="outline"
          onClick={() => {
            if (!review) close()
            else {
              preview(undefined)
              top.current?.focus()
              fail('')
              notify(false)
            }
          }}
        >
          {review ? '返回修改' : '取消'}
        </button>
        {review ? (
          <button className="primary" disabled={!agreed || blocked} onClick={save}>
            <Download size={15} />
            下载登录方案
          </button>
        ) : (
          <button
            type="submit"
            form="identity-request"
            className="primary"
            disabled={blocked || (!rotate && !accounts.length)}
          >
            核对交接
            <ArrowRight size={15} />
          </button>
        )}
      </footer>
    </div>
  )
}
