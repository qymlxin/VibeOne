import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { RuntimeDestination, engineLabels } from '../../apps/web/src/runtime-target.tsx'
const digest = (c) => 'sha256:' + c.repeat(64)
export function RuntimeStudy({ Modal }) {
  const [kind, choose] = useState('traefik'),
    [dark, theme] = useState(false),
    [open, toggle] = useState(false),
    [result, show] = useState('idle'),
    [many, setMany] = useState(false),
    [rollback, back] = useState(false)
  const gateway = ['nginx', 'traefik', 'caddy', 'haproxy'].includes(kind)
  const target = {
    kind,
    name: 'orders',
    package: 'orders',
    scope: gateway
      ? 'shop.example.com /orders/'
      : kind === 'systemd'
        ? 'orders.service'
        : kind === 'pm2' || kind === 'supervisor'
          ? 'orders'
          : 'registry.example/team/orders',
    profile: digest('d'),
  }
  const current = {
      digest: digest('a'),
      traffic: gateway ? [{ pool: 'blue', weight: 100 }] : undefined,
    },
    candidate = {
      digest: digest('e'),
      traffic: gateway
        ? [
            { pool: 'blue', weight: 80 },
            { pool: 'green', weight: 20 },
          ]
        : undefined,
    }
  const change =
    many && gateway
      ? {
          current: {
            digest: current.digest,
            stripPrefixes: ['/orders/'],
            routes: [
              { prefix: '/orders/', traffic: current.traffic },
              { prefix: '/orders/admin/', traffic: [{ pool: 'ops', weight: 100 }] },
            ],
          },
          candidate: {
            digest: candidate.digest,
            stripPrefixes: ['/orders/'],
            routes: [
              { prefix: '/orders/', traffic: candidate.traffic },
              { prefix: '/orders/admin/', traffic: [{ pool: 'ops', weight: 100 }] },
            ],
          },
        }
      : { current, candidate }
  const props = { target, selected: candidate.digest }
  const box = (
    <select
      aria-label="部署方式"
      value={kind}
      onChange={(e) => {
        choose(e.target.value)
        show('idle')
      }}
    >
      {Object.entries(engineLabels).map(([k, label]) => (
        <option key={k} value={k}>
          {label}
        </option>
      ))}
    </select>
  )
  return (
    <main className="group-study">
      <header className="section-title">
        <h1>发布与运维</h1>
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
      </header>
      <p>SHOP-45 · 订单批量导出</p>
      <button className="outline" onClick={() => setMany(!many)}>
        多路径分流
      </button>
      <RuntimeDestination {...props} change={change} rollback={rollback} />
      <div className="tools-study">
        <button
          className="primary"
          onClick={() => {
            toggle(true)
            show('idle')
          }}
        >
          创建发布计划
        </button>
        <button className="outline" onClick={() => back(!rollback)}>
          {rollback ? '发布详情' : '回滚详情'}
        </button>
      </div>
      {open && (
        <Modal title="创建发布计划 · SHOP-45" close={() => toggle(false)}>
          <form
            className="form-frame"
            onSubmit={(e) => {
              e.preventDefault()
              if (result === 'ready') toggle(false)
            }}
          >
            <div className="form-fields">
              <fieldset>
                <label>部署方式{box}</label>
                <RuntimeDestination
                  {...props}
                  change={result === 'ready' ? change : undefined}
                  check={() => {
                    show('busy')
                    setTimeout(() => show('ready'), 420)
                  }}
                  busy={result === 'busy'}
                  error={result === 'error' ? '策略指纹已变化，请运维人员核对目标。' : undefined}
                />
                <label>
                  策略与回滚条件
                  <textarea rows={3} defaultValue="观察 10 分钟，失败率超过 1% 申请回滚。" />
                </label>
              </fieldset>
            </div>
            <footer className="actions">
              <button type="button" onClick={() => show('error')}>
                模拟失败
              </button>
              <span className="grow" />
              <button className="primary" disabled={result !== 'ready'} type="submit">
                提交审批
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </main>
  )
}
