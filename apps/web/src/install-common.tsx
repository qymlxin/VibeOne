import { useId, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Check, ChevronRight, Download, ShieldCheck } from 'lucide-react'
import type { Output } from '../../../packages/contracts/install-values.ts'

export function download(value: Output) {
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

// Both offline planners validate before preview and require a new acknowledgement after editing.
export function useLocalPlan<Field extends string>(
  prepare: () => Output | { field: Field; error: string },
  afterDownload: string,
  save: (output: Output) => void = download,
) {
  const [preview, review] = useState<Output>()
  const [message, announce] = useState('')
  const [failure, failed] = useState(false)
  const [checked, accept] = useState(false)
  const [invalid, mark] = useState<Field>()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focus = () => requestAnimationFrame(() => heading.current?.focus())
  function reset() {
    mark(undefined)
    announce('')
    review(undefined)
    accept(false)
    failed(false)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (preview) {
      if (!checked) return
      try {
        save(preview)
        failed(false)
        announce('已生成 ' + preview.file + '。' + afterDownload)
      } catch {
        failed(true)
        announce('下载失败，请检查浏览器下载权限后重试。')
      }
      return
    }
    const result = prepare()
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
  function field(
    name: Field,
    text: string,
    value: string,
    update: (v: string) => void,
    placeholder = '',
    hint = '',
    optional = false,
  ) {
    return (
      <label className={invalid === name ? 'install-field invalid' : 'install-field'}>
        <span>
          {text}
          {optional && <small>选填</small>}
        </span>
        <input
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          name={name}
          maxLength={name === 'image' ? 344 : name === 'hostname' ? 253 : 80}
          aria-label={text}
          value={value}
          placeholder={placeholder}
          aria-invalid={invalid === name}
          aria-describedby={invalid === name ? id + '-error' : hint ? id + '-' + name : undefined}
          onChange={(e) => {
            reset()
            update(e.target.value)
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
  function progress(first: string) {
    return (
      <header className="install-progress">
        <div>
          <span className="install-index">{preview ? <Check size={14} /> : 1}</span>
          {first}
          <ChevronRight size={13} />
          <span className={'install-index' + (preview ? '' : ' later')}>2</span>
          <span className={preview ? '' : 'install-faded'}>核对文件</span>
        </div>
        <span>
          <ShieldCheck size={15} />
          仅在浏览器本地处理
        </span>
      </header>
    )
  }
  function confirmation({
    intro,
    title,
    hint,
    ack,
  }: {
    intro: string
    title: string
    hint: string
    ack: string
  }) {
    return (
      preview && (
        <div className="install-check">
          <p>{intro}</p>
          <pre tabIndex={0} aria-label="文件内容">
            <code>{preview.content}</code>
          </pre>
          <h3>{title}</h3>
          <p>{hint}</p>
          <pre tabIndex={0} aria-label="本地核对命令">
            <code>{preview.check}</code>
          </pre>
          <label className="install-ack">
            <input type="checkbox" checked={checked} onChange={(e) => accept(e.target.checked)} />
            <span>{ack}</span>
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
      )
    )
  }
  return { preview, form, heading, field, progress, submit, confirmation, reset, focus }
}
