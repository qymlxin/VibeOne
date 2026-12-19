import { useCallback, useState } from 'react'
import { allowed } from '../../../packages/contracts/model.ts'
import { canEditDependencies } from '../../../packages/contracts/dependencies.ts'
import type { Detail } from '../../../packages/contracts/views.ts'
import { request, useApp } from './api.ts'
import { Modal } from './ui.tsx'
import { DependencyDialog } from './dependency-dialog.tsx'
import {
  DependencyPanel,
  StatusHint,
  type Anchor,
  type Group,
  type Page,
  type Past,
  type Peer,
  type Section,
} from './dependency-view.tsx'

type Intent = { section: Section; target: Anchor; data: Group; editor: boolean }
type Props = { data: Detail; stale?: boolean; release?: boolean }

// A prerequisite can be withdrawn or delivered without a change to either
// the downstream work revision or the relationship audit sequence.
function changed(before: Group, after: Group) {
  if (before === after) return false
  return (
    before.revision !== after.revision ||
    before.history !== after.history ||
    (['waiting', 'blocking'] as const).some(
      (side) =>
        before[side].length !== after[side].length ||
        before[side].some(
          (entry, i) =>
            entry.id !== after[side][i]?.id || entry.peer.version !== after[side][i]?.peer.version,
        ),
    )
  )
}

export function Dependencies({ data, stale, release }: Props) {
  const { url, ws, workspaceStale, current, go, apply, notify, refresh } = useApp()
  const [intent, open] = useState<Intent>()
  const { item, dependencies } = data
  const writable = allowed(ws.member, 'product')
  const edit = writable && canEditDependencies(item)
  const outdated = !!stale || workspaceStale
  const path = url + '/requirements/' + item.id + '/dependencies?'
  const history = useCallback(
    (offset: number) => request<Page<Past>>(path + 'view=history&offset=' + offset),
    [path],
  )
  const candidates = useCallback(
    (q: string, offset: number) =>
      request<Page<Peer>>(
        path + new URLSearchParams({ view: 'candidates', q, offset: String(offset) }),
      ),
    [path],
  )

  function show(section: Section) {
    // Keep the selection stable if removing the last link changes the first queue row.
    if (!current.id) go('work', item.id, current.tab)
    const { id, title, version } = item
    open({ section, target: { id, title, version }, data: dependencies, editor: edit })
  }
  function close() {
    open(undefined)
  }
  function visit(id: string) {
    close()
    go('work', id, 'overview')
  }
  return (
    <>
      {release ? (
        <StatusHint waiting={dependencies.waiting.length} show={() => show('waiting')} />
      ) : (
        <DependencyPanel data={dependencies} edit={edit && !outdated} show={show} visit={visit} />
      )}
      {intent && (!intent.editor || writable) && (
        <DependencyDialog
          Modal={Modal}
          section={intent.section}
          project={ws.project.name + ' · ' + ws.project.id}
          target={intent.target}
          data={intent.data}
          edit={intent.editor && edit}
          linksChanged={changed(intent.data, dependencies)}
          stale={outdated || intent.target.version !== item.version || (intent.editor && !edit)}
          close={close}
          visit={visit}
          reload={() => {
            close()
            void refresh()
          }}
          history={history}
          candidates={candidates}
          save={async (input, key) => {
            await apply(input, key)
            close()
            notify('前置变更已记录')
          }}
        />
      )}
    </>
  )
}
