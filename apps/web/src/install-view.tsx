import { useId, useRef, useState, type FormEvent } from 'react'
import {
  Boxes,
  Layers,
  Check,
  ChevronRight,
  FileCheck2,
  ArrowLeft,
  Download,
  ShieldCheck,
  Network,
  RotateCcw,
  FileText,
} from 'lucide-react'
import {
  blankInstall,
  exampleInstall,
  prepareInstall,
  type Field,
  type Output,
} from '../../../packages/contracts/install-values.ts'
import './install-view.css'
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
function download(value: Output) {
  const link = document.createElement('a')
  const mime = value.file.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8'
  const url = URL.createObjectURL(
    new Blob([new TextEncoder().encode(value.content)], { type: mime }),
  )
  try {
    link.href = url
    link.download = value.file
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
export function InstallPlanner() {
  const [draft, set] = useState({ ...blankInstall }),
    [checked, accept] = useState(false),
    [preview, review] = useState<Output>(),
    [message, announce] = useState(''),
    [invalid, mark] = useState<Field>()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const compose = draft.method === 'compose'
  const refresh = () => {
    review(undefined)
    accept(false)
    announce('')
    mark(undefined)
  }
  const focus = () => requestAnimationFrame(() => heading.current?.focus())
  function update(field: Field, value: string) {
    refresh()
    set({ ...draft, [field]: value })
  }
  function change(method: string) {
    if (method === draft.method) return
    refresh()
    set({ ...draft, method })
  }
  function example() {
    refresh()
    set(exampleInstall(draft.method))
    focus()
  }
  function field(name: Field, placeholder = '', hint = '', optional = false) {
    return (
      <label className={invalid === name ? 'install-field invalid' : 'install-field'}>
        <span>
          {label[name]}
          {optional && <small>选填</small>}
        </span>
        <input
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          name={name}
          maxLength={name === 'image' ? 344 : name === 'hostname' ? 253 : 80}
          aria-label={label[name]}
          value={draft[name]}
          placeholder={placeholder}
          aria-invalid={invalid === name}
          aria-describedby={invalid === name ? id + '-error' : hint ? id + '-' + name : undefined}
          onChange={(e) => update(name, e.target.value)}
        />
        {hint && <small id={id + '-' + name}>{hint}</small>}
        {invalid === name && (
          <span role="alert" id={id + '-error'}>
            {message}
          </span>
        )}
      </label>
    )
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (preview) {
      if (!checked) return
      try {
        download(preview)
        announce('已生成 ' + preview.file + '。请在部署机检查实际配置。')
      } catch {
        announce('未能生成文件，请检查浏览器下载权限后重试。')
      }
      return
    }
    const result = prepareInstall(draft)
    if ('error' in result) {
      mark(result.field)
      announce(result.error)
      const input = form.current?.elements.namedItem(result.field)
      if (input instanceof HTMLElement) input.focus()
      return
    }
    mark(undefined)
    announce('')
    review(result)
    accept(false)
    focus()
  }
  const method = compose ? 'Docker Compose' : 'Kubernetes / Helm'
  const site = draft.hostname ? 'https://' + draft.hostname : '待填写'
  const routeLabel = compose ? '127.0.0.1 · ' + (draft.port || '待填写') : routes[draft.edge]
  const isExample =
    draft.hostname === 'delivery.example' || draft.image.startsWith('registry.example/')
  return (
    <section className="install-plan" aria-label="安装方案">
      <header className="install-progress">
        <div>
          <span className="install-index">{preview ? <Check size={14} /> : 1}</span>准备参数
          <ChevronRight size={13} />
          <span className={'install-index' + (preview ? '' : ' later')}>2</span>
          <span className={preview ? '' : 'install-faded'}>核对文件</span>
        </div>
        <span>
          <ShieldCheck size={15} />
          仅在浏览器本地处理
        </span>
      </header>
      <div className="install-layout">
        <form autoComplete="off" onSubmit={submit} ref={form} noValidate>
          <h2 ref={heading} tabIndex={-1}>
            {preview ? '检查 ' + preview.file : '选择部署方式'}
          </h2>
          {preview ? (
            <div className="install-check">
              <p>以下内容会原样写入文件。请只在受信任的部署机上使用。</p>
              <pre tabIndex={0} aria-label="文件内容">
                <code>{preview.content}</code>
              </pre>
              <h3>在主机核对</h3>
              <p>
                {compose
                  ? '在含 compose.yaml 的目录运行。先设置实例目录、用户和组，检查已有环境变量是否覆盖文件中的值。'
                  : '将文件放在解包后的 VibeOne 项目根目录，使用 Helm 在本地渲染。核对目标集群、命名空间和独占卷。'}
              </p>
              <pre tabIndex={0} aria-label="本地核对命令">
                <code>{preview.check}</code>
              </pre>
              <label className="install-ack">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => accept(e.target.checked)}
                />
                <span>已核对站点、镜像和目标环境。下载不会启动服务。</span>
              </label>
              <div className="install-buttons">
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    refresh()
                    focus()
                  }}
                >
                  <ArrowLeft size={15} />
                  返回编辑
                </button>
                <button className="primary" type="submit" disabled={!checked}>
                  <Download size={15} />
                  下载文件
                </button>
              </div>
              <p role="status" className="install-result">
                {message}
              </p>
            </div>
          ) : (
            <>
              <div className="install-method" role="group" aria-label="部署方式">
                <button type="button" aria-pressed={compose} onClick={() => change('compose')}>
                  <Boxes size={18} />
                  Docker Compose
                </button>
                <button type="button" aria-pressed={!compose} onClick={() => change('helm')}>
                  <Layers size={18} />
                  Kubernetes / Helm
                </button>
              </div>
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
