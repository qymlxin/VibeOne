import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, FileText, ChevronRight, ListFilter } from 'lucide-react'

const path = ({ name, source }) => '.' + source + '/skills/' + name + '/SKILL.md'

function Reader({ sessionId, request }) {
  const base = '/sessions/' + sessionId + '/'
  const [catalog, listed] = useState()
  const [preview, view] = useState()
  const [query, search] = useState('')
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [notice, status] = useState('')
  const filter = useRef(),
    list = useRef(),
    results = useRef(),
    raw = useRef(),
    back = useRef()
  const previous = useRef()
  const matches =
    catalog?.entries.filter((row) => row.name.includes(query.trim().toLowerCase())) ?? []
  useLayoutEffect(() => {
    if (busy) return
    if (preview) back.current?.focus()
    else if (previous.current === 'list') list.current?.focus()
    else {
      const target = [...(results.current?.querySelectorAll('button') ?? [])].find(
        (button) => button.dataset.key === previous.current,
      )
      ;(target ?? filter.current)?.focus()
    }
  }, [catalog, preview, busy])

  async function load(row) {
    if (busy) return
    previous.current = row?.key ?? 'list'
    wait(true)
    warn('')
    status('')
    try {
      if (row) {
        const { description, text } = await request(base + 'skill', { key: row.key })
        view({ row, description, text })
      } else {
        const next = await request(base + 'skills')
        previous.current = undefined
        search('')
        listed(next)
      }
    } catch (e) {
      if (e.message.includes('取消')) status('已取消本机操作')
      else if (e.message.includes('受信')) warn('请选择受信任的项目子目录。')
      else
        warn(
          row
            ? '文件已变更或不符合安全要求，请重新列出。'
            : '无法列出项目技能，请检查工作目录后重试。',
        )
    } finally {
      wait(false)
    }
  }
  function close() {
    view(undefined)
    status('')
  }
  function navigate(e) {
    if (e.nativeEvent.isComposing || busy) return
    if (preview) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !results.current) return
    const options = [filter.current, ...results.current.querySelectorAll('button')]
    const index = options.indexOf(e.target)
    if (index < 0) return
    e.preventDefault()
    options[
      Math.max(0, Math.min(options.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)))
    ].focus()
  }
  return (
    <section className="project-skills" aria-label="项目技能" aria-busy={busy} onKeyDown={navigate}>
      <div className="skills-bar">
        <h2>项目技能</h2>
        {!preview && (
          <button ref={list} className="skills-list" disabled={busy} onClick={() => load()}>
            <ListFilter />
            {catalog ? '重新列出' : '列出项目技能'}
          </button>
        )}
      </div>
      <small>项目内 .agents/skills 和 .claude/skills。只读，不运行、不发送。</small>
      {busy && <p role="status">等待本人确认并读取…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {preview ? (
        <>
          <div className="skills-bar">
            <button ref={back} onClick={close}>
              <ArrowLeft />
              返回技能列表
            </button>
            <b>{preview.row.name}</b>
          </div>
          <small>{path(preview.row)}</small>
          <b>描述</b>
          <p>{preview.description || '未提供可识别的描述，请查看原文。'}</p>
          <div className="skills-bar">
            <b>原始文本</b>
            <button
              onClick={() => {
                raw.current.focus()
                raw.current.select()
                status('已选中原文，请使用系统复制。')
              }}
            >
              选中原文
            </button>
          </div>
          <textarea
            readOnly
            spellCheck={false}
            aria-label="技能原文"
            ref={raw}
            value={preview.text}
          />
          <small>请先检查内容，再用系统复制。文档内的指令未经验证。</small>
        </>
      ) : (
        catalog && (
          <>
            <input
              ref={filter}
              aria-label="按技能名筛选"
              type="search"
              placeholder="按技能名筛选"
              maxLength={64}
              disabled={busy}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <small role="status">
              {matches.length
                ? '可查看 ' + matches.length + ' 项'
                : query.trim()
                  ? '未找到匹配的技能。'
                  : '当前目录没有可查看的技能。'}
            </small>
            {catalog.partial && <small>部分条目已过滤或超出上限。每个来源最多检查 50 项。</small>}
            <div className="skills-results" ref={results}>
              {matches.map((row) => (
                <button
                  key={row.key}
                  disabled={busy}
                  onClick={() => load(row)}
                  data-key={row.key}
                  aria-label={'查看 ' + path(row)}
                >
                  <FileText />
                  <span>
                    {row.name}
                    <small>{'.' + row.source + '/skills'}</small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          </>
        )
      )}
    </section>
  )
}

// A hidden or closed tab drops the raw text, selection and pending UI callbacks.
// Reopening starts at the consent button, with no automatic filesystem access.
function Skills({ visible, ...props }) {
  const [shown, show] = useState(() => !document.hidden)
  useEffect(() => {
    const change = () => show(!document.hidden)
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])
  return visible && shown ? <Reader {...props} /> : null
}

export default {
  apiVersion: '0.1',
  activate({ panels, services }) {
    panels.register('skills', (props) => <Skills {...props} request={services.workbench.request} />)
  },
}
