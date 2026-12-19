import { useId, useRef, useState, useEffect, type FormEvent } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Check,
  FileCheck2,
  ShieldCheck,
  Download,
  DatabaseBackup,
  ScanLine,
  FlaskConical,
  HardDriveDownload,
  RotateCcw,
} from 'lucide-react'
import './claim-view.css'
export type ClaimAction = 'backup' | 'verify' | 'drill' | 'restore'
export type ClaimInput = {
  action: ClaimAction
  namespace: string
  snapshot: string
  image: string
  pullSecret: string
  source: string
  archive: string
  target: string
  keySecret: string
  sha256: string
}
type Output = { file: string; content: string; check: string }
type Field = Exclude<keyof ClaimInput, 'action'>
type ErrorField = { field: Field; error: string }
const actions = [
  {
    id: 'backup',
    name: '备份',
    icon: DatabaseBackup,
    summary: '只读挂载原数据卷，在归档卷创建一份签名快照。备份前须停写并确认服务已退出。',
  },
  {
    id: 'verify',
    name: '校验',
    icon: ScanLine,
    summary: '只读核验快照的签名、摘要和数据库完整性，无需挂载原数据卷。',
  },
  {
    id: 'drill',
    name: '演练',
    icon: FlaskConical,
    summary: '在临时卷恢复副本，检查迁移和暂停范围。结束后清理副本，在线服务保持不变。',
  },
  {
    id: 'restore',
    name: '恢复',
    icon: HardDriveDownload,
    summary: '仅将快照恢复到新的空卷。保留原卷，应用切换由运维人员单独执行。',
  },
] as const
const labels: Record<Field, string> = {
  namespace: '命名空间',
  snapshot: '快照编号',
  image: '任务镜像',
  pullSecret: '镜像拉取 Secret',
  source: '原数据卷 PVC',
  archive: '归档卷 PVC',
  target: '新数据卷 PVC',
  keySecret: '密钥 Secret',
  sha256: '数据库 SHA-256',
}
export function ClaimEntry({ open }: { open: () => void }) {
  return (
    <div className="claim-entry">
      <span>
        <DatabaseBackup size={16} aria-hidden />
        已有 Kubernetes 实例
      </span>
      <button type="button" className="link" onClick={open}>
        备份与恢复
        <ChevronRight size={14} />
      </button>
    </div>
  )
}
export function ClaimPlanner({
  initial,
  close,
  prepare,
  download,
}: {
  initial: ClaimInput
  close: () => void
  prepare: (v: ClaimInput) => Output | ErrorField
  download: (file: Output) => void
}) {
  const [draft, set] = useState(initial)
  const [preview, review] = useState<Output>()
  const [message, announce] = useState('')
  const [failure, failed] = useState(false)
  const [checked, accept] = useState(false)
  const [invalid, mark] = useState<Field>()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focus = () => requestAnimationFrame(() => heading.current?.focus())
  useEffect(() => {
    heading.current?.focus()
  }, [])
  const backup = draft.action === 'backup',
    restore = draft.action === 'restore'
  const selected = actions.find((a) => a.id === draft.action)!
  function reset() {
    mark(undefined)
    announce('')
    review(undefined)
    accept(false)
    failed(false)
  }
  function change(action: ClaimAction) {
    if (draft.action === action) return
    reset()
    set({ ...draft, action, keySecret: '', sha256: '', target: '' })
  }
  function field(name: Field, placeholder: string, hint = '') {
    const text =
      name === 'keySecret' ? (backup ? '签名私钥 Secret' : '验签公钥 Secret') : labels[name]
    return (
      <label className={invalid === name ? 'install-field invalid' : 'install-field'}>
        <span>
          {text}
          {name === 'pullSecret' && <small>选填</small>}
        </span>
        <input
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          name={name}
          maxLength={name === 'image' ? 344 : 80}
          aria-label={text}
          value={draft[name]}
          placeholder={placeholder}
          aria-invalid={invalid === name}
          aria-describedby={invalid === name ? id + '-error' : hint ? id + '-' + name : undefined}
          onChange={(e) => {
            reset()
            set({ ...draft, [name]: e.target.value })
          }}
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
  function submit(e: FormEvent) {
    e.preventDefault()
    if (preview) {
      if (!checked) return
      try {
        download(preview)
        failed(false)
        announce('已生成 ' + preview.file + '。任务尚未提交到集群。')
      } catch {
        failed(true)
        announce('下载失败，请检查浏览器下载权限后重试。')
      }
      return
    }
    const result = prepare(draft)
    if ('error' in result) {
      mark(result.field)
      announce(result.error)
      const input = form.current?.elements.namedItem(result.field)
      if (input instanceof HTMLElement) input.focus()
      return
    }
    reset()
    review(result)
    focus()
  }
  const summary = [
    ['操作', selected.name],
    ['命名空间', draft.namespace],
    ['快照编号', draft.snapshot],
    ['只读来源', backup ? draft.source : draft.archive],
    ['写入位置', backup ? draft.archive : restore ? draft.target : '仅临时卷'],
    ['业务服务', backup ? '需停写' : '保持原状'],
  ]
  return (
    <section className="install-plan claim-plan" aria-label="Kubernetes 备份与恢复">
      <header className="install-progress">
        <div>
          <span className="install-index">{preview ? <Check size={14} /> : 1}</span>准备任务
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
          <button type="button" className="link claim-back" onClick={close}>
            <ArrowLeft size={14} />
            返回安装方案
          </button>
          <h2 ref={heading} tabIndex={-1}>
            {preview ? '检查 ' + preview.file : 'Kubernetes 备份与恢复'}
          </h2>
          {preview ? (
            <div className="install-check">
              <p>文件只含任务参数。请在可信部署机本地生成 Job 清单并审阅。</p>
              <pre tabIndex={0} aria-label="文件内容">
                <code>{preview.content}</code>
              </pre>
              <h3>本地渲染</h3>
              <p>在解包后的 VibeOne 根目录运行。核对集群、命名空间、挂载方式和操作影响。</p>
              <pre tabIndex={0} aria-label="本地核对命令">
                <code>{preview.check}</code>
              </pre>
              <label className="install-ack">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => accept(e.target.checked)}
                />
                <span>
                  {backup
                    ? '已了解备份前必须停写，并核对来源、归档卷和签名配置。'
                    : restore
                      ? '已确认使用独立新空卷，恢复后需人工切换。'
                      : '已核对归档卷、独立公钥和预期摘要。'}
                  下载不会运行任务。
                </span>
              </label>
              <div className="install-buttons">
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    reset()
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
              <p role={failure ? 'alert' : 'status'} className="install-result">
                {message}
              </p>
            </div>
          ) : (
            <>
              <div className="install-method claim-steps" role="group" aria-label="维护操作">
                {actions.map(({ id, name, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={draft.action === id}
                    onClick={() => change(id)}
                  >
                    <Icon aria-hidden size={16} />
                    {name}
                  </button>
                ))}
              </div>
              <p className="claim-impact" role="status">
                {selected.summary}
              </p>
              <div className="install-pair">
                {field('namespace', 'orders')}
                {field(
                  'snapshot',
                  'orders-20281220',
                  '最多 32 位，使用小写字母、数字和中间连字符。',
                )}
              </div>
              {field(
                'image',
                'registry.company.example/vibeone@sha256:…',
                '使用已核验的服务镜像摘要。',
              )}
              <div className="install-pair">
                {field('archive', 'orders-archive')}
                {(backup || restore) &&
                  field(
                    'source',
                    'orders-data',
                    restore ? '仅用于排除原卷，不会挂载。' : '只读挂载，须已停止所有写入。',
                  )}
                {restore && field('target', 'orders-recovered', '不可复用原卷或归档卷。')}
                {field('pullSecret', '默认使用集群配置')}
              </div>
              <h3>快照信任信息</h3>
              <p>只填写已有 Secret 名称，切勿粘贴密钥内容。</p>
              {field(
                'keySecret',
                backup ? 'orders-sign' : 'orders-verify',
                backup ? '需含签名文件 private.pem。' : '需含独立取得的 public.pem。',
              )}
              {!backup &&
                field(
                  'sha256',
                  '64 位小写十六进制',
                  '从独立留存的备份结果核对，不加 sha256: 前缀。',
                )}
              <div className="install-buttons">
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    set({ ...initial, action: draft.action })
                    reset()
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
        <aside aria-label="任务摘要">
          <h2>
            <FileCheck2 size={17} />
            任务摘要
          </h2>
          <dl>
            {summary.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value || '待填写'}</dd>
              </div>
            ))}
          </dl>
          <h3>
            <ShieldCheck size={15} />
            执行前确认
          </h3>
          <ul>
            <li>
              {backup
                ? '暂停入口和执行器，确认实例已正常退出，原卷没有其他挂载。'
                : '从独立渠道核对公钥和备份时记录的数据库摘要。'}
            </li>
            <li>
              {backup
                ? '为快照使用新编号。另行备份配置与凭据，保留异地加密副本。'
                : restore
                  ? '先完成演练，核对新卷为空且没有其他挂载。保留原卷以便切回。'
                  : '归档卷只读，临时存储需容纳完整副本。'}
            </li>
            <li>
              {restore
                ? '确认暂停项和成员权限后，再切换单副本服务。'
                : '检查任务完成状态和日志，独立留存核对结果。'}
            </li>
          </ul>
        </aside>
      </div>
    </section>
  )
}
