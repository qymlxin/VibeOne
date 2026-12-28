import { useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import type { Space } from './host.ts'
import { NodeOptions } from './node-options.tsx'
import './node-setup.css'

type Props = {
  project: string
  personal: boolean
  space?: Space
  stale: boolean
  refreshing: boolean
  refresh: () => void
}

export default function NodeSetup({ project, personal, space, stale, refreshing, refresh }: Props) {
  const [layout, choose] = useState('kit')
  const [message, say] = useState<{ cmd: string; ok: boolean }>()
  const command =
    layout === 'repo'
      ? 'node --experimental-strip-types apps/runner/chat/main.ts --doctor'
      : 'node --experimental-strip-types chat/main.ts --doctor'
  const filename = project === 'VO' ? 'node.key' : 'node.' + project + '.key'
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      say({ cmd: command, ok: true })
    } catch {
      say({ cmd: command, ok: false })
    }
  }
  return (
    <div className="node-setup">
      <h3>
        <b>1</b>绑定项目
      </h3>
      <dl>
        <dt>CHAT_ORIGIN</dt>
        <dd>{location.origin}</dd>
        <dt>CHAT_PROJECT</dt>
        <dd>{project}</dd>
      </dl>
      <p>
        {personal ? (
          <>
            仅在执行机读取个人目录 <code>{filename}</code> 中的项目节点凭证。
          </>
        ) : (
          '向运维获取本项目单独的节点凭证。'
        )}{' '}
        登录密钥不能代替节点凭证。请勿将任何密钥粘贴到对话里。
      </p>
      <details>
        <summary>执行机配置项</summary>
        <p>
          通过服务管理器设置上面的地址、项目和固定节点名 CHAT_INSTANCE，注入节点凭证
          CHAT_NODE。按需设置 OPENAI_API_KEY 或 ANTHROPIC_API_KEY，两家均使用官方 SDK。
        </p>
        <p>
          CHAT_WORKSPACE 指向独立的已审查目录。使用 Codex 时请选择 Git 仓库。CHAT_STATE
          放在工作目录之外，限制为节点账号私有。
        </p>
      </details>
      <h3>
        <b>2</b>在执行机离线检查
      </h3>
      <div className="row wrap between">
        <select
          aria-label="安装方式"
          value={layout}
          onChange={(e) => {
            choose(e.target.value)
            say(undefined)
          }}
        >
          <option value="kit">独立源码包</option>
          <option value="repo">仓库源码</option>
        </select>
        <button onClick={() => void copy()}>
          <Copy />
          复制检查命令
        </button>
      </div>
      <pre>{command}</pre>
      {message?.cmd === command && (
        <small role="status">{message.ok ? '已复制检查命令' : '剪贴板不可用，请手动复制。'}</small>
      )}
      <p>
        在已按锁文件安装依赖的目录运行，仅核对配置格式和官方 SDK 入口。改用 <code>--check</code>{' '}
        可检查目录，可能创建私有状态目录。
      </p>
      <h3>
        <b>3</b>核对队列后启动
      </h3>
      <p>请运维在执行机启动节点服务。默认只读，节点上线后会处理等待中的任务，可能产生费用。</p>
      <NodeOptions space={space} stale={stale} />
      <button
        aria-label="刷新节点状态"
        aria-busy={refreshing}
        disabled={refreshing}
        onClick={refresh}
      >
        <RefreshCw />
        {refreshing ? '同步中…' : stale ? '重试同步' : '刷新节点状态'}
      </button>
    </div>
  )
}
