import { useEffect } from 'react'
import {
  Boxes,
  Layers,
  Server,
  ChevronRight,
  FileCheck2,
  ShieldCheck,
  RotateCcw,
} from 'lucide-react'
import { useLocalPlan } from './install-common.tsx'
import type { Output } from '../../../packages/contracts/install-values.ts'
import type { HostInput, HostFailure } from '../../../packages/contracts/host-values.ts'
import './host-install.css'

const methods = [
  ['compose', 'Docker Compose', Boxes],
  ['helm', 'Kubernetes / Helm', Layers],
  ['linux', 'Linux 主机', Server],
] as const
export function InstallModes({
  value,
  choose,
}: {
  value: string
  choose: (method: string) => void
}) {
  return (
    <div className="install-method install-modes" role="group" aria-label="部署方式">
      {methods.map(([id, label, Icon]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => choose(id)}>
          <Icon size={17} />
          {label}
        </button>
      ))}
    </div>
  )
}
const names = { systemd: 'systemd', pm2: 'PM2', nginx: 'NGINX', traefik: 'Traefik' }
type Editor = {
  input: HostInput
  initial: HostInput
  update: (data: HostInput) => void
  choose: (method: string) => void
  prepare: (data: HostInput) => Output | HostFailure
  save?: (file: Output) => void
}
export function HostPlanner({ input, initial, update, choose, prepare, save }: Editor) {
  const { preview, form, heading, field, progress, submit, confirmation, reset, focus } =
    useLocalPlan<HostFailure['field']>(() => prepare(input), '请单独复核文件后再安装。', save)
  useEffect(() => {
    heading.current?.focus()
  }, [heading])
  const proxy = input.kind === 'nginx' || input.kind === 'traefik'
  const label = names[input.kind]
  const name = /^[a-z](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(input.release) ? input.release : '…'
  function change(data: Partial<HostInput>) {
    reset()
    update({ ...input, ...data })
  }
  const group = (title: string, keys: HostInput['kind'][]) => (
    <div className="host-file-group" role="group" aria-label={title}>
      <span>{title}</span>
      <div>
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={input.kind === k}
            onClick={() => change({ kind: k })}
          >
            {names[k]}
          </button>
        ))}
      </div>
    </div>
  )
  const lines = [
    ['本次文件', label + (proxy ? ' · HTTPS 入口' : ' · 服务进程')],
    ['站点', input.hostname ? 'https://' + input.hostname : '待填写'],
    ['本机服务', '127.0.0.1:' + (input.port || '…')],
    ['运行账号', 'vo-' + name],
    ['源码目录', '/opt/vibeone-' + name + '/current'],
    ['实例目录', '/var/lib/vibeone-' + name],
  ]
  return (
    <section className="install-plan" aria-label="安装方案">
      {progress('准备参数')}
      <div className="install-layout">
        <form autoComplete="off" onSubmit={submit} ref={form} noValidate>
          <h2 tabIndex={-1} ref={heading}>
            {preview ? '检查 ' + preview.file : '选择部署方式'}
          </h2>
          {preview ? (
            confirmation({
              intro: '核对将要保存的完整文件。安装和启用需要在目标主机另行操作。',
              title: '在主机核对',
              hint:
                input.kind === 'traefik'
                  ? 'Traefik 运行并加载文件后再在本机核对。需要系统信任的证书、443 监听器和已就绪的工作台。'
                  : proxy
                    ? '先准备证书并将文件放入 NGINX 的站点目录。检查完整配置和后端回环端口，通过后再重载。'
                    : '先核验实例、服务账号与 Node.js 路径。在独立目录比对文件，核对命令不会启动服务。',
              ack: '已核对实例、域名、回环端口和文件用途。',
            })
          ) : (
            <>
              <InstallModes value="linux" choose={choose} />
              <h3 className="host-pick">本次生成的文件</h3>
              <div className="host-files">
                {group('服务进程', ['systemd', 'pm2'])}
                {group('HTTPS 入口', ['nginx', 'traefik'])}
              </div>
              <p className="host-explain">
                {proxy
                  ? '为同机代理生成站点配置。由网关管理员准备证书、私钥和 443 端口。'
                  : '每个实例只使用一种进程管理器。另选 HTTPS 入口时会保留下面的参数。'}
              </p>
              <div className="install-pair">
                {field(
                  'release',
                  '实例名称',
                  input.release,
                  (release) => change({ release }),
                  'shop',
                  '小写字母开头，最多 24 位。',
                )}
                {field(
                  'port',
                  '主机端口',
                  input.port,
                  (port) => change({ port }),
                  '4318',
                  '仅监听本机回环地址。',
                )}
              </div>
              {field(
                'hostname',
                '站点域名',
                input.hostname,
                (hostname) => change({ hostname }),
                'desk.company.example',
                '只填域名。站点使用 HTTPS 和根路径。',
              )}
              {!proxy && (
                <label className="install-field">
                  <span>Node.js 路径</span>
                  <select
                    aria-label="Node.js 路径"
                    value={input.node}
                    onChange={(e) => change({ node: e.target.value as HostInput['node'] })}
                  >
                    <option value="local">/usr/local/bin/node</option>
                    <option value="system">/usr/bin/node</option>
                  </select>
                </label>
              )}
              <div className="install-buttons">
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    reset()
                    update({ ...initial, kind: input.kind })
                    focus()
                  }}
                >
                  <RotateCcw size={14} />
                  重置参数
                </button>
                <button type="submit" className="primary">
                  核对文件
                  <ChevronRight size={15} />
                </button>
              </div>
            </>
          )}
        </form>
        <aside aria-label="主机交接摘要">
          <h2>
            <FileCheck2 size={17} />
            主机交接摘要
          </h2>
          <dl>
            {lines.map(([key, text]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          <h3>
            <ShieldCheck size={15} />
            部署前确认
          </h3>
          <ul>
            <li>使用独立普通账号和 Node.js 22.18 及以上版本。源码目录需包含已构建的网页。</li>
            <li>每家公司单独准备实例和数据目录。只允许一个进程写入，升级前停服并备份。</li>
            <li>
              {proxy
                ? '本机先确认服务就绪，再检查 HTTPS 入口。关闭私有缓存，保护认证和回调参数。'
                : input.kind === 'pm2'
                  ? '使用专用 PM2 目录和干净环境。只运行一个 fork 进程，禁用集群和文件监视。'
                  : '使用系统级单元。应用账号仅需写入实例的 data 目录。'}
            </li>
          </ul>
        </aside>
      </div>
    </section>
  )
}
