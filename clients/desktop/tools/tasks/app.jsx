import React, { useEffect, useState } from 'react'
import { ArrowLeft, RefreshCw, Trash2 } from 'lucide-react'
import { Comparison } from '../TextReview.jsx'

const date = (stamp) => new Date(stamp).toLocaleString()
const bytes = (size) => (size == null ? '不可见' : size.toLocaleString() + ' B')
const counts = (side) =>
  side.files + ' 个文件 · 排除 ' + side.omitted + ' 项 · 仅元数据 ' + side.metadata + ' 项'
const title = (row) =>
  row.before == null ? '仅结束时可见' : row.after == null ? '仅开始时可见' : '内容有变化'

function Detail({ row, available, busy, done, revert, back }) {
  const { before, after, path } = row
  const readable =
    (!before || typeof before.text === 'string') && (!after || typeof after.text === 'string')
  const needsFiles = (!before || !after) && !available
  const label = !before ? '移至恢复区' : !after ? '按原路径新建' : '还原任务前内容'
  return (
    <>
      <div className="path-line">
        <button onClick={back} disabled={busy} aria-label="返回任务差异">
          <ArrowLeft />
        </button>
        <b>{path}</b>
        {readable && !needsFiles && (
          <button
            className={!before ? 'caution' : 'confirmed'}
            disabled={busy || done}
            onClick={revert}
          >
            {label}
          </button>
        )}
      </div>
      <div className="task-step">
        <small>
          {title(row)} · {bytes(before?.size)} → {bytes(after?.size)}
        </small>
        <details>
          <summary>查看 SHA-256 摘要</summary>
          {before && <code>开始 · {before.digest}</code>}
          {after && <code>结束 · {after.digest}</code>}
        </details>
        {readable && needsFiles && <small>新增或移除文件需启用文件操作。启用后请刷新记录。</small>}
        {(!before || !after) && <small>文件可见范围可能随 Git 忽略规则变化，请先核对来源。</small>}
      </div>
      {readable ? (
        <Comparison
          labels={['开始', '结束']}
          pair={{ item: row, snapshot: before?.text, original: after?.text }}
        />
      ) : (
        <p>二进制、超限或缺少完整文本。仅保留元数据，不能还原。</p>
      )}
    </>
  )
}

function Changes({ report, page, onPage, onDetail, back, busy }) {
  return (
    <>
      <div className="path-line">
        <button aria-label="返回任务列表" onClick={back} disabled={busy}>
          <ArrowLeft />
        </button>
        <b>{report.title}</b>
        <small>{page.total} 项变化</small>
      </div>
      <div className="task-step">
        <small>范围 · {report.scope}</small>
        <small>
          开始 {date(report.started)} · {counts(report.before)}
        </small>
        <small>
          结束 {date(report.ended)} · {counts(report.after)}
        </small>
        <small className="coverage">仅比较两个时点中可读取的路径，可能包含他人改动。</small>
        {report.retained && <small role="alert">完整基线尚未清理，可移除任务记录后重试。</small>}
      </div>
      {!page.total && <p>可比较的文件内容没有变化。</p>}
      {page.changes.map((row) => (
        <div className="path-line" key={row.path}>
          <div>
            <b>{row.path}</b>
            <small>
              {title(row)} · {bytes(row.before)} → {bytes(row.after)}
            </small>
          </div>
          <button
            aria-label={'查看任务差异 ' + row.path}
            disabled={busy}
            onClick={() => onDetail(row.path)}
          >
            {row.preview ? '查看差异' : '元数据'}
          </button>
        </div>
      ))}
      {page.pages > 1 && (
        <div className="path-line pager">
          <button disabled={busy || !page.page} onClick={() => onPage(page.page - 1)}>
            上一页
          </button>
          <small>
            {page.page + 1} / {page.pages}
          </small>
          <button
            disabled={busy || page.page + 1 >= page.pages}
            onClick={() => onPage(page.page + 1)}
          >
            下一页
          </button>
        </div>
      )}
    </>
  )
}

function Tasks({ sessionId, request, fileTarget }) {
  const endpoint = '/sessions/' + sessionId + '/'
  const [name, type] = useState('')
  const [scope, setScope] = useState(fileTarget?.path ?? '.')
  const [list, show] = useState()
  const [report, select] = useState()
  const [page, display] = useState()
  const [file, inspect] = useState()
  const [done, setDone] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [message, status] = useState('')
  function clear() {
    fail('')
    status('')
    setDone(false)
  }
  async function view(item, number = 0) {
    const value = await request(endpoint + 'page', { key: item.key, page: number })
    display(value)
    select(item)
  }
  async function act(action, item) {
    if (busy) return
    wait(true)
    clear()
    try {
      if (action === 'page') return await view(item.report, item.number)
      if (action === 'detail') {
        inspect(await request(endpoint + 'detail', { key: report.key, path: item }))
        return
      }
      if (action === 'revert') {
        await request(endpoint + 'revert', {
          key: report.key,
          path: file.path,
          before: file.before?.digest ?? null,
          after: file.after?.digest ?? null,
        })
        setDone(true)
        status(
          !file.before
            ? '已移至本机恢复区。'
            : !file.after
              ? '已按原路径新建。'
              : '已保留副本并还原。',
        )
        return
      }
      if (action === 'begin') {
        await request(endpoint + 'begin', { title: name.trim(), scope: scope.trim() || '.' })
        type('')
        status('开始时的内容已记录。完成本机操作后请手动结束。')
      }
      if (action === 'discard') {
        await request(endpoint + 'discard', { key: item.key })
        status('本机任务记录已移除。')
      }
      const result =
        action === 'finish' ? await request(endpoint + 'finish', { key: item.key }) : undefined
      show(await request(endpoint + 'tasks'))
      if (result) await view(result)
    } catch (e) {
      fail(e.message.replace(/^.*Error: /, ''))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void act('refresh')
  }, [])
  const pending = list?.records.some((item) => !item.ended)
  return (
    <section className="snapshot-compare local-tasks" aria-label="本机任务记录">
      {busy && <p role="status">正在读取或等待确认…</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {file ? (
        <Detail
          row={file}
          done={done}
          available={list.canManage}
          busy={busy}
          revert={() => act('revert')}
          back={() => {
            clear()
            inspect(undefined)
          }}
        />
      ) : report ? (
        <Changes
          report={report}
          page={page}
          busy={busy}
          onDetail={(path) => act('detail', path)}
          onPage={(number) => act('page', { report, number })}
          back={() => {
            clear()
            select(undefined)
            void act('refresh')
          }}
        />
      ) : (
        <>
          <div className="path-line">
            <b>本机记录 · {list?.records.length ?? 0} / 3</b>
            <button aria-label="刷新任务记录" disabled={busy} onClick={() => act('refresh')}>
              <RefreshCw />
            </button>
          </div>
          {list && !pending && list.records.length < 3 && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void act('begin')
              }}
            >
              <input
                aria-label="本机任务名称"
                maxLength={60}
                placeholder="本机任务名称"
                value={name}
                onChange={(e) => type(e.target.value)}
                disabled={busy}
              />
              <input
                aria-label="本机记录范围"
                maxLength={1024}
                placeholder="相对路径或 ."
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                disabled={busy}
              />
              <button className="confirmed" disabled={busy || !name.trim()}>
                开始记录
              </button>
            </form>
          )}
          <small>手动比较所选目录或文件。点号代表整个 Git 工作目录。未自动关联 Agent 执行。</small>
          {list?.records.map((item) => (
            <div className="path-line" key={item.key}>
              <div>
                <b>{item.title}</b>
                <small>
                  {date(item.started)} · {item.scope}
                </small>
                <small>
                  {item.ended ? item.changes + ' 项变化' : '等待结束 · ' + counts(item.before)}
                </small>
              </div>
              <button
                className={!item.ended ? 'confirmed' : undefined}
                disabled={busy}
                onClick={() => (item.ended ? act('page', { report: item }) : act('finish', item))}
              >
                {item.ended ? '查看记录' : '结束记录'}
              </button>
              <button
                disabled={busy}
                aria-label={'移除任务记录 ' + item.title}
                onClick={() => act('discard', item)}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          {list?.records.length === 0 && (
            <p>尚无记录。仅在受信任的项目中开始，明文副本保留在本机。</p>
          )}
          <small>
            最多 1 万个文件、64 MiB。仅保留每份 256 KiB 内的文本，正文总量每次最多 4 MiB。
          </small>
        </>
      )}
    </section>
  )
}
export default {
  apiVersion: '0.1',
  activate({ panels, services }) {
    panels.register('tasks', (props) => <Tasks {...props} request={services.workbench.request} />)
  },
}
