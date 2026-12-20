import { useState } from 'react'
import { useLocalPlan, download } from './install-common.tsx'
import { ClaimEntry, ClaimPlanner } from './claim-view.tsx'
import { blankClaim, prepareClaim } from '../../../packages/contracts/claim-values.ts'
import { ChevronRight, FileCheck2, Network, RotateCcw, FileText } from 'lucide-react'
import {
  blankInstall,
  exampleInstall,
  prepareInstall,
  type Field,
} from '../../../packages/contracts/install-values.ts'
import './install-view.css'
import { HostPlanner, InstallModes } from './host-install.tsx'
import { blankHost, prepareHost, type HostInput } from '../../../packages/contracts/host-values.ts'
const routes: Record<string, string> = {
  internal: '仅 ClusterIP',
  ingress: 'Ingress',
  gateway: 'Gateway API',
}
const label: Record<Field, string> = {
  release: '实例名称',
  hostname: '站点域名',
  image: '服务镜像',
  port: '主机端口',
  namespace: '命名空间',
  settings: '配置 ConfigMap',
  credentials: '凭据 Secret',
  claim: '数据卷声明 PVC',
  pullSecret: '镜像拉取 Secret',
  revision: '配置修订标识',
  method: '部署方式',
  edge: '外部入口',
  className: 'Ingress 类',
  tlsSecret: 'TLS Secret',
  gateway: '网关名称',
  listener: 'HTTPS 监听器名称',
}
export function InstallPlanner() {
  const [draft, set] = useState({ ...blankInstall })
  const [host, setHost] = useState<HostInput>()
  const [maintenance, show] = useState(false)
  const {
    preview,
    form,
    heading,
    field: render,
    progress,
    submit,
    confirmation,
    reset: refresh,
    focus,
  } = useLocalPlan<Field>(() => prepareInstall(draft), '请在部署机检查实际配置。')
  const compose = draft.method === 'compose'
  function update(field: Field, value: string) {
    refresh()
    set({ ...draft, [field]: value })
  }
  function change(method: string) {
    if (method === draft.method) return
    refresh()
    if (method === 'linux' && !host) {
      const { release, hostname, port } = draft
      setHost({ ...blankHost, release, hostname, port })
    }
    set({ ...draft, method })
    if (draft.method === 'linux')
      requestAnimationFrame(() =>
        form.current
          ?.querySelector<HTMLButtonElement>('.install-modes [aria-pressed=true]')
          ?.focus(),
      )
  }
  function example() {
    refresh()
    set(exampleInstall(draft.method))
    focus()
  }
  function field(name: Field, placeholder = '', hint = '', optional = false) {
    return render(
      name,
      label[name],
      draft[name],
      (value) => set({ ...draft, [name]: value }),
      placeholder,
      hint,
      optional,
    )
  }
  if (draft.method === 'linux' && host)
    return (
      <HostPlanner
        input={host}
        initial={blankHost}
        update={setHost}
        choose={change}
        prepare={prepareHost}
      />
    )
  if (maintenance)
    return (
      <ClaimPlanner
        initial={blankClaim(draft)}
        prepare={(data) => prepareClaim(data, [draft.credentials, draft.tlsSecret])}
        download={download}
        close={() => {
          show(false)
          requestAnimationFrame(() =>
            form.current?.querySelector<HTMLButtonElement>('.claim-entry button')?.focus(),
          )
        }}
      />
    )
  const method = compose ? 'Docker Compose' : 'Kubernetes / Helm'
  const site = draft.hostname ? 'https://' + draft.hostname : '待填写'
  const routeLabel = compose ? '127.0.0.1 · ' + (draft.port || '待填写') : routes[draft.edge]
  const isExample =
    draft.hostname === 'delivery.example' || draft.image.startsWith('registry.example/')
  return (
    <section className="install-plan" aria-label="安装方案">
      {progress('准备参数')}
      <div className="install-layout">
        <form autoComplete="off" onSubmit={submit} ref={form} noValidate>
          <h2 ref={heading} tabIndex={-1}>
            {preview ? '检查 ' + preview.file : '选择部署方式'}
          </h2>
          {preview ? (
            confirmation({
              intro: '以下内容会原样写入文件。请只在受信任的部署机上使用。',
              title: '在主机核对',
              hint: compose
                ? '在含 compose.yaml 的目录运行。先设置实例目录、用户和组，检查已有环境变量是否覆盖文件中的值。'
                : '将文件放在解包后的 VibeOne 项目根目录，使用 Helm 在本地渲染。核对目标集群、命名空间和独占卷。',
              ack: '已核对站点、镜像和目标环境。下载不会启动服务。',
            })
          ) : (
            <>
              <InstallModes value={draft.method} choose={change} />
              {!compose && (
                <ClaimEntry
                  open={() => {
                    refresh()
                    show(true)
                  }}
                />
              )}
              <div className="install-pair">
                {field('release', 'vibeone', '使用小写字母、数字和中间连字符。')}
                {compose
                  ? field('port', '4318', '仅绑定到主机回环地址。')
                  : field('namespace', 'vibeone', '请先在独立命名空间准备资源。')}
              </div>
              {field('hostname', 'desk.company.example', '仅填写域名，站点根路径使用 HTTPS。')}
              {field(
                'image',
                compose
                  ? '交付包镜像标签或仓库摘要'
                  : 'registry.company.example/platform/vibeone@sha256:…',
                compose
                  ? '可用已核验的本地交付标签，或使用完整仓库地址与 sha256 摘要。'
                  : '使用完整仓库地址与 sha256 摘要。集群需要能拉取该镜像。',
              )}
              {isExample && (
                <p className="install-hint" role="status">
                  示例仅供参考，请换成实际站点和服务镜像。
                </p>
              )}
              {!compose && (
                <>
                  <h3>已有资源</h3>
                  <p>只填名称，不要粘贴配置或密钥内容。配置轮换时更新修订标识。</p>
                  <div className="install-pair">
                    {field('settings')}
                    {field('credentials')}
                    {field('claim')}
                    {field('revision')}
                    {field('pullSecret', '默认使用集群配置', '', true)}
                  </div>
                  <h3>外部入口</h3>
                  <div role="group" aria-label="外部入口" className="install-method edges">
                    {Object.entries(routes).map(([key, title]) => (
                      <button
                        type="button"
                        aria-pressed={key === draft.edge}
                        key={key}
                        onClick={() => update('edge', key)}
                      >
                        {title}
                      </button>
                    ))}
                  </div>
                  {draft.edge === 'internal' ? (
                    <p>仅创建内部服务。对外开放前，由已有反向代理提供 HTTPS。</p>
                  ) : draft.edge === 'ingress' ? (
                    <div className="install-pair">
                      {field('className', 'traefik')}
                      {field('tlsSecret', 'vibeone-tls')}
                    </div>
                  ) : (
                    <div className="install-pair">
                      {field('gateway', 'company-edge')}
                      {field('listener', 'https')}
                    </div>
                  )}
                </>
              )}
              <div className="install-buttons">
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    refresh()
                    set({ ...blankInstall, method: draft.method })
                    focus()
                  }}
                >
                  <RotateCcw size={14} />
                  重置参数
                </button>
                <button className="primary" type="submit">
                  核对文件
                  <ChevronRight size={15} />
                </button>
              </div>
            </>
          )}
        </form>
        <aside aria-label="交接摘要">
          <h2>
            <FileCheck2 size={17} />
            交接摘要
          </h2>
          <dl>
            <div>
              <dt>部署方式</dt>
              <dd>{method}</dd>
            </div>
            <div>
              <dt>站点</dt>
              <dd>{site}</dd>
            </div>
            <div>
              <dt>{compose ? '主机入口' : '访问方式'}</dt>
              <dd>{routeLabel}</dd>
            </div>
            {!compose && (
              <div>
                <dt>命名空间</dt>
                <dd>{draft.namespace || '待填写'}</dd>
              </div>
            )}
            <div>
              <dt>生成文件</dt>
              <dd>
                {preview?.file ||
                  (draft.release || '…') + (compose ? '.compose.env' : '.values.json')}
              </dd>
            </div>
          </dl>
          <h3>
            <Network size={15} />
            部署前确认
          </h3>
          <ul>
            <li>每家企业使用独立实例，单进程写入数据卷。</li>
            <li>
              {compose
                ? '在主机准备实例目录、UID、GID。确认目录和权限后再启动。'
                : '提前创建配置、凭据与独占数据卷。卸载不会删除这些外部资源。'}
            </li>
            <li>
              {compose || draft.edge === 'internal'
                ? '由企业网关配置域名、TLS 证书并保留请求 Host。'
                : draft.edge === 'gateway'
                  ? '核对同命名空间已有网关和允许该站点的 HTTPS 监听器。'
                  : '核对 Ingress 控制器、TLS 证书与 HTTP 跳转策略。'}
            </li>
          </ul>
          {!preview && (
            <button type="button" className="link" onClick={example}>
              <FileText size={14} />
              填入示例参数
            </button>
          )}
        </aside>
      </div>
    </section>
  )
}
