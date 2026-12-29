import { useState } from 'react'
import { ArrowRight, CheckCircle2, LockKeyhole, Moon, Sun } from 'lucide-react'
import './environment.css'
export function EnvironmentStudy() {
  const [state, set] = useState('busy'),
    [dark, theme] = useState(false)
  const closed = state === 'closed',
    free = state === 'ready'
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
      <p>{state === 'busy' ? 'VO-122 · 统一对账单金额精度' : 'VO-121 · 商品详情页图片加载优化'}</p>
      {state === 'busy' ? (
        <>
          <section className="target-busy">
            <div>
              <LockKeyhole size={16} />
              <strong>预发演练正在使用中</strong>
            </div>
            <p>当前需求可退回修改，待环境释放后再批准。</p>
            <button className="link" onClick={() => set('watch')}>
              查看占用需求 VO-121 <ArrowRight size={13} />
            </button>
          </section>
          <button className="outline" onClick={() => set('returned')}>
            退回计划
          </button>
          <button className="primary" disabled>
            批准计划
          </button>
        </>
      ) : state === 'returned' ? (
        <p role="status">发布计划已退回。</p>
      ) : closed ? (
        <>
          <section className="observation-proof">
            <h3>交付时的健康记录</h3>
            {[
              ['订单 API · HTTP 200', '72', 'efbd13c2-965b-43fa-ad66-8db3bb46883d'],
              [
                '网关证书 · TLS · 剩余 90 天 · 要求 ≥ 30 天 · 2027-03-20 02:23:10 UTC 到期',
                '88',
                '998b546a-198b-41be-a6ec-cdbc019bc95e',
              ],
              [
                '入口解析 · DNS A · 2 条记录与预期一致',
                '12',
                '145484b6-0237-4118-b2f1-81db2639d8bd',
              ],
            ].map(([summary, latency, id]) => (
              <article key={id}>
                <strong>
                  <CheckCircle2 size={16} />
                  {summary}
                </strong>
                <p>周衡 · 12 月 19 日 10:20 · {latency} ms</p>
                <code>{id}</code>
              </article>
            ))}
          </section>
          <button className="outline" onClick={() => set('busy')}>
            重置示例
          </button>
        </>
      ) : (
        <>
          <section className="target-busy">
            <strong>{free ? '观察项已通过' : '交付前还需处理'}</strong>
            <p>{free ? '已获取部署后的健康结果。' : '订单 API 需要在关联事件恢复后重新检查。'}</p>
            {!free && <p>网关证书 · 剩余有效期不足 30 天，请续期后重新检查。</p>}
            {!free && <p>迁移验收 · 需要在本次下发后启动的 Job，请核对执行时间。</p>}
            <button className="link" onClick={() => set('ready')}>
              立即检查
              <ArrowRight size={14} />
            </button>
          </section>
          <button className="primary" disabled={!free} onClick={() => set('closed')}>
            确认交付
          </button>
        </>
      )}
    </main>
  )
}
