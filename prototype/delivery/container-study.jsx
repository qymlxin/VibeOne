import { useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import './container-study.css'

const attempt = '530c601f-c7cb-487f-9aaf-a1938dd37670'
export function ContainerStudy() {
  const [engine, set] = useState('Docker')
  const [dark, theme] = useState(false)
  const [state, change] = useState('等待回执')
  return (
    <main
      className="container-study"
      style={{ maxWidth: 685, margin: '38px auto', padding: '0 16px' }}
    >
      <h1>订单服务</h1>
      <h2>生产环境 · {engine}</h2>
      <section className="record">
        <div className="clusters">
          <ArrowLeftRight size={15} />
          <strong>部署 · {state}</strong>
          <small>陈晨 下发</small>
          <time>19:03</time>
        </div>
        <code>{attempt}</code>
        {state === '需核对流水线' && (
          <p className="warn">
            下发结果不明确，请用上方请求编号核对部署平台，并由已授权流水线补送回执。系统不会自动重发。
          </p>
        )}
        {state !== '失败' && (
          <details className="note" style={{ marginTop: 10 }}>
            <summary>{engine} 主机对账指引</summary>
            <p>
              请主机管理员在项目目录中将 R 设为接收器目录，先查看本次请求。以下两条命令仅用于核对。
            </p>
            <p>
              <code
                tabIndex={0}
                onFocus={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)}
              >
                npm run -s runtime -- status "$R" {attempt}
              </code>
            </p>
            <p>若请求长时间未完成，请确认没有其他操作，停接收器后再检查正式、备用和候选容器。</p>
            <p>
              <code
                tabIndex={0}
                onFocus={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)}
              >
                npm run -s runtime -- reconcile "$R" {attempt}
              </code>
            </p>
            <p>
              只有部署中断且能确认候选从未启动时，管理员才可在主机上审阅恢复计划。回滚中断或结果不明请升级处理，勿重发请求。
            </p>
          </details>
        )}
        {state === '失败' && (
          <p className="text">经主机管理员确认，原服务身份及版本已恢复，候选未启动。</p>
        )}
      </section>
      <div className="actions" style={{ flexWrap: 'wrap' }}>
        <button className="outline" onClick={() => set(engine === 'Docker' ? 'Podman' : 'Docker')}>
          切换容器引擎
        </button>
        <button className="outline" onClick={() => change('需核对流水线')}>
          模拟中断
        </button>
        <button className="outline" onClick={() => change('失败')}>
          模拟人工核对完成
        </button>
        <button className="outline" onClick={() => change('等待回执')}>
          重查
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
    </main>
  )
}
