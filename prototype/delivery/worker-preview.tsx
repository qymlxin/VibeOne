import { HostInstructions } from '../../apps/web/src/worker-service.tsx'
import { useState } from 'react'
import {
  ArrowUpRight,
  Download,
  RefreshCw,
  ShieldCheck,
  Server,
  CircleCheck,
  Terminal,
  Play,
} from 'lucide-react'
import type { Engine } from '../../packages/contracts/model.ts'
import type { WorkerReport, WorkerPlan } from '../../packages/contracts/worker-setup.ts'
import { downloadJson } from '../../apps/web/src/download.ts'
import { engineText, roleText } from '../../apps/web/src/labels.ts'
import '../../apps/web/src/worker-setup.css'

interface Props {
  data?: WorkerReport
  loading: boolean
  failed: boolean
  reload: () => void
  configure: () => void
  visit: (id: string) => void
}
const sdk = { codex: 'Codex SDK', claude: 'Claude Agent SDK' }
const showTime = (iso: string) => iso.slice(0, 16).replace('T', ' ') + ' UTC'
export function WorkerSetup({ data, loading, failed, reload, configure, visit }: Props) {
  const [selection, choose] = useState<Engine[]>([])
  const [saved, download] = useState('')
  const [message, announce] = useState('')
  const unavailable = loading || failed
  const refresh = (
    <button className="small outline" type="button" disabled={loading} onClick={reload}>
      <RefreshCw size={14} />
      {loading ? '刷新中' : failed ? '重试' : '刷新状态'}
    </button>
  )
  if (!data)
    return (
      <section className="worker-setup">
        <div className="worker-top">
          <p role={failed ? 'alert' : 'status'}>
            {failed ? '无法读取执行器状态。' : '正在读取执行器状态…'}
          </p>
          {failed && refresh}
        </div>
      </section>
    )
  const file = data.project + '.worker.json'
  const enabled = data.engines
    .filter((e) => e.allowed && selection.includes(e.engine))
    .map((e) => e.engine)
  const ready = enabled.length > 0 && !unavailable && (data.configured || data.demo)
  const plan: WorkerPlan = {
    format: 'io.vibeone.worker.v1',
    project: data.project,
    origin: data.origin,
    engines: enabled,
    readOnly: data.readOnly,
    demo: data.demo,
  }
  const signature = JSON.stringify(plan)
  function save() {
    if (!ready) return
    try {
      downloadJson(new TextEncoder().encode(JSON.stringify(plan, null, 2) + '\n'), file)
      download(signature)
      announce('已生成 ' + file + '，请在执行器核对项目、平台地址与读写策略。')
    } catch {
      download('')
      announce('文件未生成，请检查浏览器下载权限。')
    }
  }
  return (
    <section className="worker-setup" aria-label="执行器交接">
      <div className="worker-top">
        <div>
          <strong>{data.project}</strong>
          <span>{data.origin}</span>
        </div>
        {refresh}
      </div>
      {data.demo && <p className="worker-caution">演示样例 · 仅供预览，执行器会拒绝此文件。</p>}
      {failed && (
        <p role="alert" className="worker-caution">
          刷新失败，显示的是上次结果。请重试后再下载。
        </p>
      )}
      <div className="worker-sub">
        <h2>选择官方 SDK</h2>
        <span>
          <ShieldCheck size={14} />
          {data.readOnly ? '仅允许只读协作' : '按角色授权读写'}
        </span>
      </div>
      <p>
        每个项目使用一台隔离执行器。在线表示收到心跳。成功回执取近 30
        天内启动且上报用量的最近一次成功任务，按 UTC 计日。
      </p>
      {!data.configured && (
        <div className="worker-note">
          <span>项目尚未启用执行器。</span>
          <button className="link" onClick={configure}>
            配置接入
            <ArrowUpRight size={14} />
          </button>
        </div>
      )}
      <div className="worker-options" role="group" aria-label="允许接入的引擎">
        {data.engines.map(({ engine, allowed, online, success }) => (
          <div className="worker-row" key={engine}>
            <label>
              <input
                type="checkbox"
                aria-label={engineText[engine]}
                disabled={!allowed || (!data.configured && !data.demo) || unavailable}
                checked={enabled.includes(engine)}
                onChange={(e) => {
                  choose(
                    e.target.checked ? [...enabled, engine] : enabled.filter((id) => id !== engine),
                  )
                  download('')
                  announce('')
                }}
              />
              <span>
                <strong>{engineText[engine]}</strong>
                <small>{sdk[engine]}</small>
              </span>
            </label>
            <div className="worker-status" data-online={allowed && online && data.configured}>
              <i aria-hidden />
              {!allowed
                ? '策略未开放'
                : !data.configured
                  ? '未配置'
                  : online
                    ? '执行器在线'
                    : '未在线'}
            </div>
            {success ? (
              <div className="worker-success">
                <button className="link" onClick={() => visit(success.requirement)}>
                  <CircleCheck size={14} />
                  {success.requirement} · {roleText[success.role]}
                  <ArrowUpRight size={13} />
                </button>
                <small>{showTime(success.at)}</small>
              </div>
            ) : (
              <span className="worker-none">暂无成功回执</span>
            )}
          </div>
        ))}
      </div>
      <div className="worker-handoff">
        <div>
          <strong>
            {enabled.length ? '已选 ' + enabled.length + ' 个引擎' : '选择执行器实际配置的引擎'}
          </strong>
          <p>文件只含项目、平台地址、所选引擎、读写策略及格式标记。密钥与本地路径留在主机。</p>
        </div>
        <button className="primary" type="button" onClick={save} disabled={!ready}>
          <Download size={15} />
          {data.demo ? '下载演示样例' : '下载接入文件'}
        </button>
      </div>
      <div role="status" className="worker-result">
        {saved && saved !== signature ? '接入参数已变化，请重新下载。' : message}
      </div>
      <h2>在专用主机上验收</h2>
      <HostInstructions
        plan={plan}
        ready={ready}
        configured={data.configured}
        downloaded={saved === signature}
        loading={loading}
        failed={failed}
      >
        <p>
          安装相同版本的执行器。按指南挂载独立凭据，设置项目、平台地址、源仓库和检出目录。将核对过的文件放在项目根目录外。
        </p>
        <ol className="worker-steps">
          <li>
            <Server size={17} />
            <div>
              <strong>本机自检</strong>
              <p>检查 Git 与隔离目录，全程离线。</p>
            </div>
            <code>npm run worker:check -- --from ../{file}</code>
          </li>
          <li>
            <Terminal size={17} />
            <div>
              <strong>检查平台连接</strong>
              <p>核对项目权限，不领单、不请求模型。</p>
            </div>
            <code>npm run worker:probe -- --from ../{file}</code>
          </li>
          <li>
            <Play size={17} />
            <div>
              <strong>授权后启动</strong>
              <p className="worker-caution">可能立即领取任务并计费。</p>
            </div>
            <code>npm run worker -- --from ../{file}</code>
          </li>
        </ol>
      </HostInstructions>
      <p className="worker-foot">
        先用合成内容试跑一次只读角色，再刷新核对回执。用量由执行器上报，费用以厂商账单为准。
        <br />
        状态采集于 {showTime(data.captured)}
      </p>
    </section>
  )
}
