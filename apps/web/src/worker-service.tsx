import { useState, type ReactNode } from 'react'
import type { WorkerPlan } from '../../../packages/contracts/worker-setup.ts'
import { Server, Terminal, Play } from 'lucide-react'
import './worker-service.css'

type Props = {
  plan: WorkerPlan
  ready: boolean
  configured: boolean
  downloaded: boolean
  loading: boolean
  failed: boolean
  children: ReactNode
}

function instruction({ plan, ready, configured, downloaded, loading, failed }: Props) {
  if (loading || failed) return '等待最新状态，刷新成功后再核对。'
  if (plan.demo) return '演示文件不能生成服务。请在已接入的企业项目中下载。'
  if (!configured) return '请先配置项目执行器。'
  if (!plan.origin.startsWith('https://')) return 'Linux 服务需要 HTTPS 平台地址。'
  if (!ready) return '请先选择执行器实际配置的引擎。'
  if (!downloaded) return '请下载当前选择对应的接入文件，再查看生成命令。'
  return ''
}
export function HostInstructions(props: Props) {
  const { plan, children } = props
  const [service, show] = useState(false)
  const hint = instruction(props)
  const project = plan.project
  const engines = plan.engines.join(',')
  const command =
    /^[A-Z][A-Z0-9]{1,11}$/.test(project) &&
    /^(codex|claude|codex,claude|claude,codex)$/.test(engines) &&
    typeof plan.readOnly === 'boolean'
      ? 'npm run worker:systemd -- --from ../' +
        project +
        '.worker.json --project "$VIBEONE_PROJECT" --origin "$VIBEONE_ORIGIN" --engines ' +
        engines +
        ' --access ' +
        (plan.readOnly ? 'read-only' : 'workspace-write') +
        ' --dir ../' +
        project +
        '-worker-units'
      : ''
  return (
    <>
      <div className="worker-method" role="group" aria-label="主机运行方式">
        <button type="button" aria-pressed={!service} onClick={() => show(false)}>
          终端
        </button>
        <button type="button" aria-pressed={service} onClick={() => show(true)}>
          Linux 服务
        </button>
      </div>
      {!service ? (
        children
      ) : (
        <section className="worker-service" aria-label="Linux 服务交接">
          <p>在独立 Linux 主机上用 systemd 管理执行器。仅生成文件，安装和启动由运维另行确认。</p>
          <div className="worker-prep">
            <strong>准备服务文件</strong>
            {hint || !command ? (
              <p role="status">{hint || '请重新核对项目和引擎。'}</p>
            ) : (
              <>
                <p>
                  在主机独立设置 VIBEONE_PROJECT 和
                  VIBEONE_ORIGIN。将下载文件放在源码上一级，选择全新的输出目录。聚焦命令即可全选。
                </p>
                <code
                  aria-label="生成服务文件命令"
                  tabIndex={0}
                  onFocus={(e) => {
                    const selection = window.getSelection()
                    if (!selection) return
                    const range = document.createRange()
                    range.selectNodeContents(e.currentTarget)
                    selection.removeAllRanges()
                    selection.addRange(range)
                  }}
                >
                  {command}
                </code>
              </>
            )}
            <p>按源码内 docs/guides/worker-service.zh-CN.md 核对目录、账号、凭据与单元内容。</p>
          </div>
          <ol className="worker-steps">
            <li>
              <Server size={17} />
              <div>
                <strong>断网自检</strong>
                <p>检查方案摘要、凭据与本地检出。</p>
              </div>
              <code>vibeone-worker-check.service</code>
            </li>
            <li>
              <Terminal size={17} />
              <div>
                <strong>只读核对平台</strong>
                <p>不领取任务，不联系模型服务。</p>
              </div>
              <code>vibeone-worker-probe.service</code>
            </li>
            <li>
              <Play size={17} />
              <div>
                <strong>授权后启动</strong>
                <p className="worker-caution">可能立即领取任务并计费。</p>
              </div>
              <code>vibeone-worker.service</code>
            </li>
          </ol>
        </section>
      )}
    </>
  )
}
