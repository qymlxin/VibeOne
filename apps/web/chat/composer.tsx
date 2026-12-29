import { personalApp } from './personal.ts'
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  UsersRound,
  Maximize2,
  Minimize2,
  ArrowUp,
  AtSign,
  ChevronDown,
  Paperclip,
  Puzzle,
  Slash,
  X,
} from 'lucide-react'
import {
  bytes,
  engineName,
  match,
  trigger,
  type Agent,
  type Engine,
  type Effort,
  type Session,
  type Trigger,
} from './host.ts'
import type { Bundle } from './catalog.ts'
import { draftApps, replaceToken, type Shortcut } from './shortcuts.ts'
import { handoffRequest } from './proposal.ts'
import { inputWarning } from './node-options.tsx'
import type { OptionalInput } from './host.ts'
import { Recipients, ConfirmDispatch, EffortSelect } from './dispatch.tsx'
import { ImageDraft } from './pictures.tsx'
import { prepare } from './images.ts'
import { Starter } from './starter.tsx'
import { Avatar } from './avatar.tsx'
import type { Apply } from './ui.tsx'
// Only explicit mentions and handoffs pin the recipient. Plain drafts follow
// a change of the session default, including while this composer is unmounted.
type Draft = {
  images?: string[]
  text: string
  agentId?: string
  recipients?: string[]
  effort?: Effort
}
export class Drafts {
  intro = ''
  readonly data = new Map<string, Draft>()
  readonly sources = new Map<string, { id: string; seq: number }>()
  forget(id: string) {
    this.data.delete(id)
    this.sources.delete(id)
    for (const [fork, source] of this.sources) if (source.id === id) this.sources.delete(fork)
  }
  focus?: () => boolean
  insert?: (text: string, recipient?: string) => void
}
const templates = [
  {
    label: '/plan',
    detail: '梳理计划',
    text: '请先分析目标与约束，给出分步计划、风险和验证方式，等我确认后再实施。\n',
  },
  {
    label: '/review',
    detail: '评审改动',
    text: '请检查以下改动，按严重程度列出问题、复现条件、修复建议和缺失的测试。\n',
  },
  {
    label: '/test',
    detail: '整理测试用例',
    text: '请按场景整理验收条件、边界情况与回归测试用例。\n',
  },
  {
    label: '/summary',
    detail: '总结上下文',
    text: '请总结已确认的决策、当前进度与尚未解决的问题。\n',
  },
]
type Option = { label: string; detail: string; text: string; agent?: Agent; app?: Bundle }
export function Composer({
  drafts,
  session,
  agents,
  engines,
  inputs,
  local,
  setup,
  apply,
  busy,
  extras,
  packages,
  shortcut,
  follow,
}: {
  drafts: Drafts
  session: Session
  agents: Agent[]
  engines: Engine[]
  inputs?: OptionalInput[]
  local: boolean
  setup?: () => void
  apply: Apply
  busy: boolean
  extras?: ReactNode
  packages: Bundle[]
  shortcut: (choice: Shortcut) => void
  follow: () => void
}) {
  const saved = drafts.data.get(session.id)
  const [draft, set] = useState<Draft>(saved ?? { text: '' })
  const [panel, display] = useState<'choose' | 'confirm'>()
  const [reading, read] = useState(false)
  const processing = useRef(false)
  const [expanded, expand] = useState(false)
  const [suggest, show] = useState<Trigger>(),
    [index, pick] = useState(0),
    [problem, warn] = useState('')
  const current = draft.agentId ? agents.find((a) => a.id === draft.agentId) : agents[0]
  const ids = draft.recipients ?? (current ? [current.id] : [])
  const receivers = ids.map((id) => agents.find((a) => a.id === id)).filter((a): a is Agent => !!a)
  const matched = ids.length === receivers.length && !!current
  const online = matched && receivers.every((a) => engines.includes(a.engine))
  const warning = inputWarning(online, inputs, !!draft.effort, !!draft.images?.length)
  const multi = ids.length > 1
  const capacity = 20 - session.queued
  const input = useRef<HTMLTextAreaElement>(null),
    file = useRef<HTMLInputElement>(null)
  const pendingCaret = useRef<{ draft: Draft; position: number } | undefined>(undefined)
  const length = bytes(draft.text.trim())
  const valid =
    matched &&
    (!personalApp || (online && !warning)) &&
    length > 0 &&
    length <= 32000 &&
    !busy &&
    !reading &&
    !draft.text.includes('\0') &&
    capacity >= ids.length
  const options: Option[] = !suggest
    ? []
    : (suggest.kind === '@'
        ? agents.map((agent) => ({
            label: agent.name,
            detail: engineName[agent.engine],
            text: '',
            agent,
          }))
        : matched && !multi && agents.length > 1
          ? [
              ...templates,
              {
                label: '/handoff',
                detail: '请求转交建议',
                text: handoffRequest(agents.filter((a) => a.id !== current.id)),
              },
            ]
          : templates
      ).filter((o) => match(o.label + ' ' + o.detail, suggest.query))
  if (suggest && !reading && !busy) options.push(...draftApps(packages, suggest))
  function change(next: Draft, position?: number) {
    pendingCaret.current = position === undefined ? undefined : { draft: next, position }
    drafts.data.set(session.id, next)
    set(next)
    warn('')
  }
  function update(text: string, caret: number) {
    change({ ...draft, text })
    pick(0)
    show(trigger(text, caret))
  }
  function choose(option: Option) {
    if (!suggest) return
    if (option.app) {
      const fresh = () => {
        if (!input.current?.isConnected || (drafts.data.get(session.id) ?? draft) !== draft)
          throw Error('草稿已变更，请关闭后重新选择。')
      }
      shortcut({
        bundle: option.app,
        prepare(chunk) {
          fresh()
          const { text, position } = replaceToken(draft.text, suggest, chunk)
          return () => {
            fresh()
            change({ ...draft, text }, position)
          }
        },
      })
      show(undefined)
      return
    }
    change(
      {
        ...draft,
        recipients: option.agent ? undefined : draft.recipients,
        text: draft.text.slice(0, suggest.from) + option.text + draft.text.slice(suggest.to),
        agentId: option.agent?.id ?? draft.agentId,
      },
      suggest.from + option.text.length,
    )
    show(undefined)
  }
  function menu(kind: '/' | '@') {
    const at = input.current?.selectionStart ?? draft.text.length
    show(suggest?.kind === kind ? undefined : { kind, from: at, to: at, query: '' })
    pick(0)
    input.current?.focus()
  }
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = '0px'
    el.style.height = expanded ? '42dvh' : Math.max(54, Math.min(180, el.scrollHeight + 3)) + 'px'
    // Set the caret with the matching value commit. A later animation frame
    // could overwrite a fresh user selection just before replacement input.
    if (pendingCaret.current?.draft === draft) {
      const { position } = pendingCaret.current
      pendingCaret.current = undefined
      el.focus()
      el.setSelectionRange(position, position)
    }
    drafts.focus = () => {
      el.focus()
      return document.activeElement === el
    }
    drafts.insert = (chunk: string, recipient?: string) => {
      const d = drafts.data.get(session.id) ?? draft
      const text = d.text + (d.text ? '\n' : '') + chunk
      if (bytes(text) > 32000 || text.includes('\0'))
        throw Error('合并草稿超过 32,000 字节或含无效字符，请缩短或修改正文。')
      change(
        {
          ...d,
          text,
          recipients: recipient ? undefined : d.recipients,
          agentId: recipient ?? d.agentId,
        },
        text.length,
      )
      show(undefined)
    }
    return () => {
      drafts.focus = undefined
      drafts.insert = undefined
    }
  })
  async function attach(list: FileList | null) {
    if (!list?.length || processing.current || busy) return
    processing.current = true
    read(true)
    warn('')
    try {
      const { images, chunk } = await prepare(Array.from(list), 2 - (draft.images?.length ?? 0))
      if (!input.current) return
      const latest = drafts.data.get(session.id) ?? draft
      const text = latest.text + (chunk && latest.text ? '\n' : '') + chunk
      if (bytes(text) > 32000 || text.includes('\0'))
        throw Error('含附件的正文不能超过 32,000 字节。')
      const combined = [...(latest.images ?? []), ...images]
      if (combined.length > 2) throw Error('每条消息最多添加两张图片。')
      change({ ...latest, text, images: combined.length ? combined : undefined }, text.length)
      show(undefined)
    } catch (error) {
      if (input.current) warn(error instanceof Error ? error.message : '读取文件失败，请重试。')
    } finally {
      processing.current = false
      read(false)
    }
  }
  function send() {
    if (!valid || processing.current) return
    if (multi) display('confirm')
    else submit()
  }
  function submit() {
    if (!valid || !current) return
    display(undefined)
    const text = draft.text.trim()
    void apply(
      multi || draft.effort || draft.images
        ? {
            type: 'turn.dispatch',
            id: session.id,
            text,
            agentIds: ids,
            effort: draft.effort,
            images: draft.images,
          }
        : { type: 'turn.send', id: session.id, text, agentId: current.id },
      () => {
        if (drafts.data.get(session.id) === draft) {
          const cleared = { text: '', agentId: draft.agentId, effort: draft.effort }
          expand(false)
          change(cleared, 0)
          show(undefined)
          follow()
        }
      },
    )
  }
  return (
    <>
      {!session.turnCount && (
        <Starter
          title="从一个目标开始"
          members={receivers}
          engines={engines}
          effort={draft.effort}
          disabled={busy || reading}
          insert={(value) => {
            try {
              drafts.insert?.(value)
            } catch (e) {
              warn(e instanceof Error ? e.message : '未能插入草稿。')
            }
          }}
        />
      )}
      <div className="compose read">
        {panel === 'choose' && (
          <Recipients
            {...{ agents, ids, engines, busy, capacity }}
            close={() => display(undefined)}
            choose={(next) => {
              display(undefined)
              change(
                { ...draft, agentId: next[0], recipients: next.length > 1 ? next : undefined },
                draft.text.length,
              )
            }}
          />
        )}
        {panel === 'confirm' && (
          <ConfirmDispatch
            agents={receivers}
            {...{ busy, engines, valid, warning }}
            text={draft.text.trim()}
            effort={draft.effort}
            images={draft.images?.length ?? 0}
            close={() => display(undefined)}
            send={submit}
          />
        )}
        <div
          className={'box' + (expanded ? ' expanded' : '')}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void attach(e.dataTransfer.files)
          }}
        >
          {reading && <small role="status">正在准备附件…</small>}
          {!!draft.images?.length && (
            <ImageDraft
              images={draft.images}
              busy={busy || reading}
              remove={(i) => {
                const images = draft.images!.filter((_, j) => i !== j)
                change({ ...draft, images: images.length ? images : undefined })
              }}
            />
          )}
          {suggest && (
            <div
              className="suggestions"
              id="draft-suggestions"
              role="listbox"
              aria-label={suggest.kind === '@' ? '会话成员' : '提示模板'}
            >
              {options.map((o, i) => (
                <Fragment key={o.app ? 'app:' + o.app.manifest.id : 'entry:' + o.label}>
                  {i === 0 && !o.app && (
                    <span className="draft-group" role="presentation">
                      {suggest.kind === '@' ? '会话成员' : '提示模板'}
                    </span>
                  )}
                  {o.app && !options[i - 1]?.app && (
                    <span className="draft-group" role="presentation">
                      插件 · 插入草稿
                    </span>
                  )}
                  <button
                    type="button"
                    tabIndex={-1}
                    title={o.app?.manifest.id}
                    id={'candidate-' + i}
                    role="option"
                    aria-selected={i === index}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(o)}
                  >
                    {o.agent && <Avatar agent={o.agent} />}
                    {o.app && <Puzzle size={15} />}
                    <span className="cut">{o.label}</span>
                    <small className="cut">{o.detail}</small>
                  </button>
                </Fragment>
              ))}
              {!options.length && <small>无匹配项，按 Esc 继续输入</small>}
            </div>
          )}
          <button
            className="icon compose-expand"
            aria-label={expanded ? '收起输入区' : '展开输入区'}
            title={expanded ? '收起输入区' : '展开输入区'}
            onClick={() => {
              expand(!expanded)
              input.current?.focus()
            }}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <textarea
            aria-label="消息"
            ref={input}
            value={draft.text}
            aria-autocomplete="list"
            aria-controls={suggest ? 'draft-suggestions' : undefined}
            aria-activedescendant={options[index] ? 'candidate-' + index : undefined}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault()
                void attach(e.clipboardData.files)
              }
            }}
            onChange={(e) => update(e.target.value, e.target.selectionStart)}
            placeholder="输入消息，@ 成员，/ 模板"
            onClick={(e) => {
              show(trigger(draft.text, e.currentTarget.selectionStart))
              pick(0)
            }}
            onBlur={() => show(undefined)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (suggest) {
                if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
                  e.preventDefault()
                  const next =
                    (index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) %
                    Math.max(options.length, 1)
                  pick(next)
                  document.getElementById('candidate-' + next)?.scrollIntoView({ block: 'nearest' })
                  return
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  show(undefined)
                  return
                }
                if (!e.shiftKey && (e.key === 'Enter' || (e.key === 'Tab' && options.length))) {
                  e.preventDefault()
                  if (options[index]) choose(options[index])
                  return
                }
                if (['ArrowLeft', 'ArrowRight', 'End', 'Home'].includes(e.key)) show(undefined)
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (!e.repeat) send()
              }
            }}
          />
          <div className="row compose-actions">
            <input
              hidden
              type="file"
              multiple
              ref={file}
              onChange={(e) => {
                void attach(e.target.files)
                e.target.value = ''
              }}
            />
            <button
              className="icon"
              title="添加文本或图片 · 可拖入或粘贴"
              aria-label="添加附件"
              disabled={busy || reading}
              onClick={() => file.current?.click()}
            >
              <Paperclip />
            </button>
            <button
              className="icon"
              title="提示模板"
              aria-label="提示模板"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => menu('/')}
            >
              <Slash />
            </button>
            <button
              className="target"
              aria-label={
                multi
                  ? '选择单人，当前 ' + ids.length + ' 人'
                  : current
                    ? '选择成员，当前 ' + current.name
                    : '重新选择成员'
              }
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => menu('@')}
            >
              <AtSign />
              <span className="cut">
                {multi ? ids.length + ' 人' : (current?.name ?? '请选择成员')}
              </span>
              <ChevronDown size={13} />
            </button>
            {(agents.length > 1 || multi) && (
              <button
                className="icon multiple"
                title="多人指派"
                aria-label="选择多位接收者"
                aria-pressed={multi}
                onClick={() => display('choose')}
              >
                <UsersRound />
              </button>
            )}
            <EffortSelect
              effort={draft.effort}
              onChange={(effort) => change({ ...draft, effort })}
            />
            {extras}
            <span className="grow" />
            {length > 25000 && (
              <small className={length > 32000 ? 'danger' : ''}>{length}/32000</small>
            )}
            <button
              className="send icon"
              aria-label="发送"
              title={
                personalApp && (!online || warning)
                  ? '请先连接对应的本机智能体并核对输入'
                  : warning || !online || session.paused
                    ? 'Enter 排队 · Shift+Enter 换行'
                    : 'Enter 发送 · Shift+Enter 换行'
              }
              disabled={!valid}
              onClick={send}
            >
              <ArrowUp />
            </button>
          </div>
        </div>
        {problem && (
          <div className="error" role="alert">
            {problem}
            <button className="icon" aria-label="关闭提示" onClick={() => warn('')}>
              <X />
            </button>
          </div>
        )}
        {ids.length > capacity && (
          <small role="status">
            还可排队 {capacity} 条，当前需要 {ids.length} 条。
          </small>
        )}
        {matched && warning && (
          <small role="status" className="node-warning">
            {warning}
          </small>
        )}
        {matched && current ? (
          <small className="foot">
            <span role="status">
              {personalApp ? '本机模式' : local ? '本地 Host' : '服务端 Host'} ·{' '}
              {multi ? ids.length + ' 位成员' : engineName[current.engine]}{' '}
              {personalApp && !online ? (
                '尚未连接，草稿会保留在当前窗口。'
              ) : (
                <>
                  {session.paused
                    ? '队列暂停'
                    : online
                      ? personalApp
                        ? '已连接'
                        : '在线'
                      : '离线，上线后执行'}{' '}
                  · {session.queued ? session.queued + ' 条排队 · ' : ''}执行可能计费
                </>
              )}
            </span>
            {(personalApp || !online) && setup && (
              <button
                className="setup-link"
                data-personal={personalApp ? '' : undefined}
                disabled={busy}
                aria-label={personalApp ? '本机智能体' : '接入执行节点'}
                onClick={setup}
              >
                {personalApp ? '本机智能体' : '如何接入'}
              </button>
            )}
          </small>
        ) : (
          <small className="foot danger" role="alert">
            原接收者已离开这场对话，请用 @ 重新选择成员。
          </small>
        )}
      </div>
    </>
  )
}
