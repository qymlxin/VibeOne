import { useCallback, useRef, useState } from 'react'
import {
  ChevronRight,
  CircleMinus,
  ClipboardPlus,
  Link2,
  Plus,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react'
import {
  allowed,
  chatChannels,
  type Intake,
  type Source,
} from '../../../packages/contracts/model.ts'
import type { OpenDraft, DraftTarget } from '../../../packages/contracts/intake-drafts.ts'
import { choiceKey, type Choices } from './excerpt-view.tsx'
import { RequestDraft, PersonalDrafts, original } from './draft-dialogs.tsx'
import { useApp, usePage, request } from './api.ts'
import type { TicketHistory, TicketPreview } from '../../../packages/contracts/ticket-imports.ts'
import { ReplyEntry } from './replies.tsx'
import { ImportButton, TicketDialog } from './ticket-view.tsx'
import { WecomProof } from './wecom-view.tsx'
import { BatchFilter, Provenance } from './ticket-origin.tsx'
import './source-filter.css'
import { sourceText, when } from './labels.ts'
import { Icon, Form, Modal, PageShell, value } from './ui.tsx'
import { DefinitionForm, type Draft } from './forms.tsx'
import { ConversationBar, OriginalList } from './draft-review.tsx'
import { SourceDetails } from './work.tsx'
import { Entries, RequirementPicker, Toolbar } from './collection.tsx'

const channels: Source[] = [
  ...chatChannels,
  'jira',
  'github',
  'gitlab',
  'cloudevents',
  'csv',
  'manual',
  'incident',
]
type Mode = 'import' | 'add' | 'link' | 'dismiss' | 'restore' | 'drafts' | 'preview' | 'selected'
type Scope = Intake['state'] | 'all'
function manual(entries: Intake[]): Draft {
  const description = entries.map((i) => i.text).join('\n\n')
  return {
    title: (entries[0]?.text.split(/\r?\n/)[0] ?? '').slice(0, 72),
    description: description.length <= 12000 ? description : '',
  }
}
export function Inbox() {
  const { ws, demo, current, go, apply, notify, url, workspaceStale } = useApp()
  const [batch, setBatch] = useState<string>()
  const imports = url + '/ticket-imports'
  const history = useCallback(
    (offset: number) => request<TicketHistory>(imports + '?offset=' + offset),
    [imports],
  )
  const [q, search] = useState(current.id ?? ''),
    [scope, filter] = useState<Scope>(current.id ? 'all' : 'pending')
  const [choices, choose] = useState<Choices>(() => new Map())
  const [picked, setPicked] = useState<Intake[]>([]),
    [preview, show] = useState<Intake[]>([])
  const [mode, open] = useState<Mode>(),
    [initial, draft] = useState<Draft>()
  const [target, confirm] = useState<DraftTarget>()
  const [review, inspect] = useState<OpenDraft>()
  const items = picked.map((i) => i.id)
  const [source, setSource] = useState<Source | ''>('')
  const picker = useRef<HTMLSelectElement>(null)
  const [conversation, group] = useState<{ name: string; id: string }>()
  const selectedList = useRef<HTMLDivElement>(null)
  const page = usePage('intake', scope, q, { source, conversation: conversation?.id, batch })
  const available =
    conversation && page.settled
      ? (page.data?.items ?? [])
          .filter((i) => i.state === 'pending' && !items.includes(i.id))
          .reverse()
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .slice(0, Math.max(0, 30 - items.length))
      : []
  const canSort = allowed(ws.member, 'product')
  const canPick = canSort && (scope === 'pending' || scope === 'dismissed')
  const close = () => open(undefined)
  function select(next: Intake[]) {
    const remaining = new Set(next.map(choiceKey))
    choose((previous) => new Map([...previous].filter(([key]) => remaining.has(key))))
    setPicked(next)
  }
  function change(next: Scope) {
    filter(next)
    select([])
  }
  function toggle(entry: Intake) {
    if (items.includes(entry.id)) select(picked.filter((i) => i.id !== entry.id))
    else if (items.length < 30) select([...picked, entry])
    else notify('一次最多处理 30 条，请分批整理')
  }
  function remove(id: string) {
    const index = picked.findIndex((i) => i.id === id)
    if (index < 0) return
    const rest = picked.filter((i) => i.id !== id)
    select(rest)
    if (!rest.length) close()
    requestAnimationFrame(() => {
      const focus =
        selectedList.current?.querySelectorAll<HTMLButtonElement>('.original-row button')[
          Math.min(rest.length - 1, index)
        ] ?? picker.current
      focus?.focus()
    })
  }
  function read(entries: Intake[]) {
    show(entries)
    open('preview')
  }
  return (
    <PageShell
      subtitle="归集工单与会话，保留每一条原始反馈。"
      action={
        allowed(ws.member, 'product', 'developer', 'reviewer', 'operator') && (
          <div className="ti-tools">
            <ReplyEntry />
            {canSort && <ImportButton open={() => open('import')} />}
            <button className="primary" onClick={() => open('add')}>
              <Plus size={15} />
              录入消息
            </button>
          </div>
        )
      }
    >
      <Toolbar
        query={q}
        search={search}
        placeholder="搜索消息、发件人或来源"
        scope={scope}
        change={change}
        filters={{ pending: '待整理', linked: '已关联', dismissed: '已忽略', all: '全部' }}
      >
        <select
          aria-label="收件来源"
          className={'source-select' + (source ? ' active' : '')}
          ref={picker}
          value={source}
          onChange={(e) => {
            group(undefined)
            setBatch(undefined)
            setSource(channels.find((k) => k === e.target.value) ?? '')
          }}
        >
          <option value="">全部来源</option>
          {channels.map((channel) => (
            <option key={channel} value={channel}>
              {sourceText[channel]}
            </option>
          ))}
        </select>
      </Toolbar>
      {batch && (
        <BatchFilter
          id={batch}
          clear={() => {
            setBatch(undefined)
            setSource('')
            picker.current?.focus()
          }}
        />
      )}
      <ConversationBar
        name={conversation?.name}
        clear={() => {
          group(undefined)
          picker.current?.focus()
        }}
        collect={
          canSort && scope === 'pending' ? () => select([...picked, ...available]) : undefined
        }
        count={available.length}
        drafts={canSort && !demo ? () => open('drafts') : undefined}
      />
      {canPick && !!picked.length && (
        <div className="selection">
          <button className="link" onClick={() => open('selected')}>
            已选 {picked.length} 条<ChevronRight size={14} />
          </button>
          <span className="grow" />
          {scope === 'pending' ? (
            <>
              <button className="outline small" onClick={() => open('dismiss')}>
                <CircleMinus size={14} />
                忽略
              </button>
              <button className="outline small" onClick={() => open('link')}>
                <Link2 size={14} />
                关联需求
              </button>
              {ws.draftTarget && (
                <button className="outline small" onClick={() => confirm(ws.draftTarget)}>
                  <Sparkles size={14} />
                  AI 整理
                </button>
              )}
              <button className="primary small" onClick={() => draft(manual(picked))}>
                <ClipboardPlus size={14} />
                {picked.length > 1 ? '合并建单' : '创建需求'}
              </button>
            </>
          ) : (
            <button className="outline small" onClick={() => open('restore')}>
              <Undo2 size={14} />
              恢复收件
            </button>
          )}
          <Icon label="取消选择" icon={X} onClick={() => select([])} />
        </div>
      )}
      <Entries
        query={page}
        empty={
          conversation || source || q.trim()
            ? '没有匹配的收件。'
            : scope === 'pending'
              ? '待整理收件已清空。'
              : '此分类没有消息。'
        }
        emptyAction={
          conversation || source || q.trim() ? (
            <button
              className="link"
              onClick={() => {
                group(undefined)
                setBatch(undefined)
                setSource('')
                search('')
                picker.current?.focus()
              }}
            >
              清除筛选
            </button>
          ) : undefined
        }
      >
        {(i) => (
          <section className={'intake record' + (items.includes(i.id) ? ' picked' : '')} key={i.id}>
            {canPick && (
              <label className="check">
                <input
                  type="checkbox"
                  aria-label={'选择 ' + i.author + ' 的消息'}
                  checked={items.includes(i.id)}
                  onChange={() => toggle(i)}
                />
              </label>
            )}
            <div className="grow">
              <div className="clusters">
                <span className={'badge channel ' + i.source}>{sourceText[i.source]}</span>
                <strong>{i.author}</strong>
                <small>{i.origin}</small>
                <span className="grow" />
                <time>{when(i.createdAt)}</time>
              </div>
              {i.imported && <Provenance data={i.imported} />}
              {i.wecom && <WecomProof evidence={i.wecom} />}
              <button className="message" onClick={() => read([i])}>
                {i.text}
              </button>
              <div className="clusters muted">
                {i.conversation && !conversation && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setBatch(undefined)
                      group({ id: i.conversation!, name: sourceText[i.source] + ' · ' + i.origin })
                      requestAnimationFrame(() =>
                        document.querySelector<HTMLButtonElement>('.conversation-pill')?.focus(),
                      )
                    }}
                  >
                    同会话 <ChevronRight size={13} />
                  </button>
                )}
                {i.requirement && (
                  <button className="link" onClick={() => go('work', i.requirement)}>
                    已关联 {i.requirement}
                    <ChevronRight size={13} />
                  </button>
                )}
                {i.reason && <span>忽略原因 · {i.reason}</span>}
                {scope === 'all' && i.state === 'pending' && (
                  <button className="link" onClick={() => change('pending')}>
                    待整理
                    <ChevronRight size={13} />
                  </button>
                )}
                {scope === 'all' && i.state === 'dismissed' && (
                  <button className="link" onClick={() => change('dismissed')}>
                    前往恢复
                    <ChevronRight size={13} />
                  </button>
                )}
              </div>
            </div>
          </section>
        )}
      </Entries>
      {canSort && !ws.draftBot && scope === 'pending' && (
        <div className="muted list-actions">
          可手动合并消息。接入企业自有接口、火山方舟或阿里云百炼后，可选用 AI 整理草稿。
          <button className="link" onClick={() => go('integrations')}>
            查看集成
            <ChevronRight size={13} />
          </button>
        </div>
      )}
      {mode === 'import' && canSort && (
        <TicketDialog
          Modal={Modal}
          project={ws.project.name + ' · ' + ws.project.id}
          close={close}
          stale={workspaceStale}
          preview={(rows) => request<TicketPreview>(imports + '/preview', { rows })}
          save={async (rows, token, key) =>
            (await apply({ type: 'import.tickets', rows, token }, key)).id
          }
          load={history}
          showBatch={(id, pending) => {
            close()
            setSource('csv')
            group(undefined)
            search('')
            change(pending ? 'pending' : 'all')
            setBatch(id)
            page.jump(0)
            requestAnimationFrame(() => picker.current?.focus())
          }}
        />
      )}
      {mode === 'add' && (
        <Form
          title="录入消息"
          close={close}
          submit="放入收件箱"
          success="已录入消息"
          send={async (f, _, key) => {
            await apply(
              {
                type: 'intake.add',
                text: value(f, 'text'),
                author: value(f, 'author') || undefined,
                origin: value(f, 'origin') || undefined,
              },
              key,
            )
            search('')
            group(undefined)
            setBatch(undefined)
            setSource('')
            change('pending')
            page.jump(0)
          }}
        >
          <label>
            消息原文
            <textarea
              name="text"
              rows={6}
              required
              maxLength={12000}
              placeholder="粘贴工单内容或记录业务反馈"
            />
          </label>
          <div className="field-grid">
            <label>
              发件人（可选）
              <input name="author" placeholder={ws.member.name} maxLength={180} />
            </label>
            <label>
              来源（可选）
              <input name="origin" placeholder="例如 客服回访" maxLength={180} />
            </label>
          </div>
        </Form>
      )}
      {mode === 'selected' && (
        <Modal title={'已选消息 · ' + picked.length} close={close}>
          <div ref={selectedList}>
            <OriginalList entries={picked.map(original)} remove={remove} />
          </div>
        </Modal>
      )}
      {mode === 'preview' && (
        <Modal close={close} title={'原始消息 · ' + preview.length}>
          <SourceDetails entries={preview} />
        </Modal>
      )}
      {target && (
        <RequestDraft
          entries={picked}
          target={target}
          choices={choices}
          choose={choose}
          review={inspect}
          close={() => confirm(undefined)}
        />
      )}
      {mode === 'drafts' && <PersonalDrafts review={inspect} close={close} />}
      {review && (
        <DefinitionForm
          fromDraft={review}
          close={() => {
            inspect(undefined)
            requestAnimationFrame(() =>
              document.querySelector<HTMLButtonElement>('.draft-open')?.focus(),
            )
          }}
        />
      )}
      {mode === 'link' && (
        <Form
          title="关联到已有需求"
          submit="确认关联"
          close={close}
          send={async (f, _, key) => {
            const [id, version] = value(f, 'requirement').split('@')
            if (!id || !version) throw Error('请选择一条未交付的需求')
            await apply({ type: 'intake.link', items, id, version: Number(version) }, key)
            select([])
            go('work', id)
          }}
        >
          <div className="note">{picked.length} 条消息将作为补充来源保留，需求范围不会被改写。</div>
          <RequirementPicker onlyActive />
        </Form>
      )}
      {mode === 'dismiss' && (
        <Form
          title={'忽略 ' + picked.length + ' 条收件'}
          submit="确认忽略"
          close={close}
          danger
          send={async (f, _, key) => {
            await apply({ type: 'intake.dismiss', items, reason: value(f, 'reason') }, key)
            select([])
          }}
        >
          <label>
            忽略原因
            <textarea
              required
              name="reason"
              maxLength={2400}
              rows={3}
              placeholder="说明不纳入需求池的原因"
            />
          </label>
        </Form>
      )}
      {mode === 'restore' && (
        <Form
          title="恢复收件"
          submit="恢复"
          close={close}
          send={async (_, __, key) => {
            await apply({ type: 'intake.restore', items }, key)
            change('pending')
          }}
        >
          <p>将 {picked.length} 条消息恢复到待整理列表。</p>
        </Form>
      )}
      {initial && <DefinitionForm items={items} initial={initial} close={() => draft(undefined)} />}
    </PageShell>
  )
}
