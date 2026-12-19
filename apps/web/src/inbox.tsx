import { useRef, useState } from 'react'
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
import { allowed, type Intake, type Source } from '../../../packages/contracts/model.ts'
import { useApp, usePage, request } from './api.ts'
import './source-filter.css'
import { sourceText, when } from './labels.ts'
import { Icon, Form, Modal, PageShell, value } from './ui.tsx'
import { DefinitionForm, type Draft } from './forms.tsx'
import { SourceDetails } from './work.tsx'
import { Entries, RequirementPicker, Toolbar } from './collection.tsx'

const channels: Source[] = [
  'feishu',
  'dingtalk',
  'jira',
  'github',
  'gitlab',
  'cloudevents',
  'manual',
  'incident',
]
type Mode = 'add' | 'link' | 'dismiss' | 'restore' | 'bot' | 'preview'
type Scope = Intake['state'] | 'all'
function manual(entries: Intake[]): Draft {
  const description = entries.map((i) => i.text).join('\n\n')
  return {
    title: (entries[0]?.text.split(/\r?\n/)[0] ?? '').slice(0, 72),
    description: description.length <= 12000 ? description : '',
  }
}
export function Inbox() {
  const { ws, url, current, go, apply, notify, refresh } = useApp()
  const [q, search] = useState(current.id ?? ''),
    [scope, filter] = useState<Scope>(current.id ? 'all' : 'pending')
  const [picked, select] = useState<Intake[]>([]),
    [preview, show] = useState<Intake[]>([])
  const [mode, open] = useState<Mode>(),
    [initial, draft] = useState<Draft>()
  const items = picked.map((i) => i.id)
  const [source, setSource] = useState<Source | ''>('')
  const picker = useRef<HTMLSelectElement>(null)
  const page = usePage('intake', scope, q, { source })
  const canSort = allowed(ws.member, 'product')
  const canPick = canSort && (scope === 'pending' || scope === 'dismissed')
  const bot = ws.draftBot === 'ark' ? '火山方舟' : '阿里云百炼'
  const close = () => open(undefined)
  function change(next: Scope) {
    filter(next)
    select([])
  }
  function toggle(entry: Intake) {
    if (items.includes(entry.id)) select(picked.filter((i) => i.id !== entry.id))
    else if (items.length < 30) select([...picked, entry])
    else notify('一次最多处理 30 条，请分批整理')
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
          <button className="primary" onClick={() => open('add')}>
            <Plus size={15} />
            录入消息
          </button>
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
          onChange={(e) => setSource(channels.find((k) => k === e.target.value) ?? '')}
        >
          <option value="">全部来源</option>
          {channels.map((channel) => (
            <option key={channel} value={channel}>
              {sourceText[channel]}
            </option>
          ))}
        </select>
      </Toolbar>
      {canPick && !!picked.length && (
        <div className="selection">
          <button className="link" onClick={() => read(picked)}>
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
              {ws.draftBot && (
                <button className="outline small" onClick={() => open('bot')}>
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
          source || q.trim()
            ? '没有匹配的收件。'
            : scope === 'pending'
              ? '待整理收件已清空。'
              : '此分类没有消息。'
        }
        emptyAction={
          source || q.trim() ? (
            <button
              className="link"
              onClick={() => {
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
              <button className="message" onClick={() => read([i])}>
                {i.text}
              </button>
              <div className="clusters muted">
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
          可手动合并消息。配置独立的火山方舟或阿里云百炼机器人后，可选用 AI 整理草稿。
          <button className="link" onClick={() => go('integrations')}>
            查看集成
            <ChevronRight size={13} />
          </button>
        </div>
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
      {mode === 'preview' && (
        <Modal close={close} title={'原始消息 · ' + preview.length}>
          <SourceDetails entries={preview} />
        </Modal>
      )}
      {mode === 'bot' && ws.draftBot && (
        <Form
          title="核对发送内容"
          submit={'发送至' + bot}
          close={close}
          send={async () => {
            const result = await request<Draft>(url + '/draft', { items })
            draft(result)
            void refresh()
          }}
        >
          <div className="note info">
            仅将下方 {items.length} 条消息的正文发送到已配置的{bot}
            ，可能产生费用。请核对敏感信息。返回的草稿需要人工确认。
          </div>
          <SourceDetails entries={picked} />
        </Form>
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
