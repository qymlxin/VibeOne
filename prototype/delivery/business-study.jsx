import { useRef, useState } from 'react'

export const assertions = [
  {
    id: 'assertion',
    type: 'select',
    title: '响应验证',
    initial: 'none',
    options: [
      ['none', '仅检查 HTTP 连通性'],
      ['json', 'JSON 字段匹配'],
      ['text', '纯文本匹配'],
    ],
    hint: '生产环境须匹配业务响应。仅填写公开的状态值。',
  },
  {
    id: 'pointer',
    title: 'JSON 字段路径',
    placeholder: '/status',
    when: ['assertion', 'json'],
    hint: '用 / 分隔，最多 8 层，如 /data/0/ready。',
  },
  {
    id: 'valueType',
    type: 'select',
    title: '预期类型',
    initial: 'string',
    options: [
      ['string', '字符串'],
      ['boolean', '布尔值'],
      ['integer', '整数'],
    ],
    when: ['assertion', 'json'],
  },
  {
    id: 'jsonValue',
    title: '预期字段值',
    placeholder: 'UP',
    hint: '区分大小写。布尔值填 true 或 false。',
    when: ['assertion', 'json'],
  },
  {
    id: 'textValue',
    title: '预期纯文本',
    placeholder: 'ok',
    hint: '完整匹配，允许末尾一次换行。',
    when: ['assertion', 'text'],
  },
]

export function businessInput(v, production = false) {
  const { assertion, pointer, valueType, jsonValue, textValue } = v
  if (assertion === 'none') {
    if (production) throw Error('请选择 JSON 字段或纯文本匹配，完成生产业务验收配置。')
    return { assertion }
  }
  if (assertion === 'json') {
    if (!/^(?:\/[a-z0-9_.-]+){1,8}$/i.test(pointer))
      throw Error('请核对「JSON 字段路径」，如 /status。')
    if (valueType === 'boolean' && !['true', 'false'].includes(jsonValue))
      throw Error('预期字段值须为 true 或 false。')
    if (valueType === 'integer' && !/^(?:0|-?[1-9]\d*)$/.test(jsonValue))
      throw Error('预期字段值须为整数。')
    return { assertion, pointer, valueType, jsonValue }
  }
  return { assertion, textValue }
}

export function BusinessStudy({ Modal }) {
  const [open, toggle] = useState(false)
  const [dark, theme] = useState(false)
  const [values, set] = useState({ production: 'yes', assertion: 'none', valueType: 'string' })
  const [error, fail] = useState('')
  const [ready, review] = useState(false)
  const [notice, say] = useState('')
  const alert = useRef()
  function change(id, value) {
    set((v) => ({ ...v, [id]: value }))
    fail('')
  }
  function submit(e) {
    e.preventDefault()
    try {
      businessInput(values, values.production === 'yes')
      review(true)
    } catch (e) {
      fail(e.message)
      requestAnimationFrame(() => alert.current?.focus())
    }
  }
  return (
    <main style={{ maxWidth: 685, margin: '42px auto', padding: '0 16px' }}>
      <h1>订单服务</h1>
      <h2>生产环境 · 已批准</h2>
      <p className="connection-warning">
        缺少独立业务检查。请评审员退回开发，在接入配置中为当前 HTTP 检查补充响应验证，再重新申请。
      </p>
      <div className="actions">
        <button className="primary" disabled>
          下发发布
        </button>
        <button className="outline" onClick={() => say('已退回开发')}>
          退回开发
        </button>
      </div>
      <p role="status">{notice}</p>
      <div className="actions">
        <button className="outline" onClick={() => toggle(true)}>
          部署接收器
        </button>
        <button
          className="outline"
          onClick={() => {
            theme(!dark)
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
          }}
        >
          切换主题
        </button>
      </div>
      {open && (
        <Modal title="部署接收器" close={() => toggle(false)}>
          <form className="form-frame receiver-form" onSubmit={submit}>
            <div className="receiver-step">
              <span>{ready ? '4' : '2'} / 4</span>
              <h3>{ready ? '核对配置' : '环境与检查'}</h3>
              <small>Docker</small>
            </div>
            <div className="form-fields">
              <fieldset>
                {error && (
                  <div className="connection-warning" role="alert" tabIndex={-1} ref={alert}>
                    {error}
                  </div>
                )}
                {ready ? (
                  <dl className="receiver-summary">
                    <div>
                      <dt>环境</dt>
                      <dd>SHOP / live · {values.production === 'yes' ? '生产' : '非生产'}</dd>
                    </div>
                    <div>
                      <dt>健康检查</dt>
                      <dd>https://orders.example/ready</dd>
                    </div>
                    <div>
                      <dt>响应验证</dt>
                      <dd>{assertions[0].options.find(([key]) => key === values.assertion)[1]}</dd>
                    </div>
                  </dl>
                ) : (
                  <>
                    <label>
                      业务健康地址
                      <input defaultValue="https://orders.example/ready" />
                    </label>
                    <label className="connector-choice">
                      <input
                        type="checkbox"
                        checked={values.production === 'yes'}
                        onChange={(e) => change('production', e.target.checked ? 'yes' : 'no')}
                      />
                      设为生产环境
                    </label>
                    {assertions
                      .filter((f) => !f.when || values[f.when[0]] === f.when[1])
                      .map(({ id, title, options, hint, placeholder }) => {
                        const props = {
                          name: id,
                          'aria-label': title,
                          value: values[id] ?? '',
                          onChange: (e) => change(id, e.target.value),
                          required: true,
                        }
                        return (
                          <label key={id}>
                            {title}
                            {options ? (
                              <select {...props}>
                                {options.map(([key, label]) => (
                                  <option key={key} value={key}>
                                    {label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input {...props} placeholder={placeholder} />
                            )}
                            {hint && <small>{hint}</small>}
                          </label>
                        )
                      })}
                  </>
                )}
              </fieldset>
            </div>
            <footer className="actions">
              {ready ? (
                <button type="button" className="outline" key="back" onClick={() => review(false)}>
                  上一步
                </button>
              ) : (
                <button className="primary">核对配置</button>
              )}
            </footer>
          </form>
        </Modal>
      )}
    </main>
  )
}

const options = [
  { id: 'orders-verify', name: '订单验收', kind: 'JSON 字段匹配', digest: 'a2e019cb'.repeat(8) },
  { id: 'orders-text', name: '下单验证', kind: '纯文本匹配', digest: 'a386df30'.repeat(8) },
]
export function UpgradeStudy({ Modal }) {
  const [ready, add] = useState(false)
  const [reviewer, switchUser] = useState(false)
  const [approved, approve] = useState()
  const [open, show] = useState(false)
  const [id, set] = useState('')
  const [verified, verify] = useState(false)
  const [dark, theme] = useState(false)
  const selected = options.find((o) => o.id === id)
  function close() {
    show(false)
    verify(false)
    set('')
  }
  return (
    <main className="subpage" style={{ maxWidth: 700, margin: '42px auto', padding: '0 16px' }}>
      <div className="section-title">
        <h2>发布与运维</h2>
        <div className="tools">
          <button className="outline">申请回滚</button>
          <button className="primary" disabled>
            确认交付
          </button>
        </div>
      </div>
      <div className="note">
        <strong>补充业务验收</strong>
        {approved ? (
          <>
            <p className="text">
              林评审已批准 {approved.name} · {approved.id} · {approved.kind}
            </p>
            <p>请重新检查以下全部观察项。交付后，将响应验证加入该环境的检查清单。</p>
          </>
        ) : (
          <>
            <p>本计划在升级前已上线。补充验收仅对本次部署生效，保留原观察项和回滚目标。</p>
            {!ready ? (
              <p className="warn">
                请管理员在接入配置中新增同环境的 HTTP 检查，选择 JSON
                字段或纯文本匹配，使用新资源编号。
              </p>
            ) : reviewer ? (
              <button className="outline" onClick={() => show(true)}>
                审批补充检查
              </button>
            ) : (
              <p className="warn">请由原申请人和下发人之外的评审员核对并批准。</p>
            )}
          </>
        )}
      </div>
      <div className="actions">
        <button className="outline" onClick={() => add(true)}>
          模拟接入
        </button>
        <button className="outline" onClick={() => switchUser(true)}>
          切换评审员
        </button>
        <button
          className="outline"
          onClick={() => {
            theme(!dark)
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
          }}
        >
          切换主题
        </button>
      </div>
      {open && (
        <Modal title="审批补充检查 · SHOP-12" close={close}>
          <form
            className="form-frame"
            onSubmit={(e) => {
              e.preventDefault()
              if (selected && verified) {
                approve(selected)
                close()
              }
            }}
          >
            <div className="form-fields">
              <fieldset>
                <div className="note">
                  <strong>订单生产环境 · live</strong>
                  <p>部署尝试</p>
                  <code style={{ overflowWrap: 'anywhere' }}>
                    3bcdde60-cf48-47db-b123-6b9775309be1
                  </code>
                  <p>仅可批准一次。原发布和回滚目标保留。</p>
                </div>
                <label>
                  补充检查
                  <select
                    aria-label="补充检查"
                    required
                    value={id}
                    onChange={(e) => {
                      set(e.target.value)
                      verify(false)
                    }}
                  >
                    <option value="">请选择业务检查</option>
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} · {o.id}
                      </option>
                    ))}
                  </select>
                </label>
                {selected && (
                  <div className="note">
                    <strong>{selected.kind} · 资源指纹</strong>
                    <code style={{ display: 'block', overflowWrap: 'anywhere', marginTop: 6 }}>
                      {selected.digest}
                    </code>
                  </div>
                )}
                <label>
                  审批依据
                  <textarea
                    name="reason"
                    required
                    rows={3}
                    placeholder="说明该检查如何验证本次业务变更"
                  />
                </label>
                <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
                  <input
                    type="checkbox"
                    checked={verified}
                    disabled={!selected}
                    onChange={(e) => verify(e.target.checked)}
                  />
                  <span>已与主机核对检查地址、规则和完整资源指纹</span>
                </label>
              </fieldset>
            </div>
            <footer className="actions">
              <button type="button" className="outline" onClick={close}>
                取消
              </button>
              <span className="grow" />
              <button className="primary" disabled={!verified || !selected}>
                确认批准
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </main>
  )
}
