import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { DeliveryEvidence } from '../../../packages/contracts/evidence.ts'
import type { Requirement } from '../../../packages/contracts/model.ts'
import { useApp, request } from './api.ts'
import { downloadJson } from './download.ts'
import { ExportDetails, verifiedBytes } from './evidence-view.tsx'
import { Modal, Waiting } from './ui.tsx'

function Archive({ item }: { item: Requirement }) {
  const { ws, url, sessionRevision } = useApp()
  const path = url + '/requirements/' + item.id + '/evidence'
  const result = useQuery({
    queryKey: ['data', url, sessionRevision, 'evidence', item.id, item.version],
    gcTime: 0,
    queryFn: async () => {
      const { snapshot, sha256 } = await request<DeliveryEvidence>(path)
      if (
        !snapshot ||
        snapshot.format !== 'io.vibeone.delivery.v1' ||
        snapshot.project !== ws.project.id ||
        snapshot.requirement?.id !== item.id ||
        snapshot.requirement.version !== item.version ||
        typeof sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(sha256)
      )
        throw new Error('档案与本次交付不符，请重新加载。')
      const { data } = await verifiedBytes(snapshot, sha256)
      const { closure } = snapshot
      const summary = {
        id: item.id,
        version: item.version,
        operator: ws.members.find((m) => m.id === closure.operator)?.name ?? closure.operator,
        sequence: closure.sequence,
        closed: new Date(closure.at).toLocaleString('zh-CN', {
          dateStyle: 'medium',
          timeStyle: 'short',
          hour12: false,
        }),
        sha256,
        counts: {
          sources: snapshot.sources.length,
          designs: snapshot.designs.length,
          tasks: snapshot.tasks.length,
          runs: snapshot.runs.length,
          decisions: snapshot.decisions.length,
          checks: snapshot.checks.length,
          attempts: snapshot.releases.reduce((count, r) => count + r.attempts.length, 0),
          observations: snapshot.observations.length,
          recoveries: new Set([
            ...snapshot.recoveries.map((r) => r.id),
            ...snapshot.releases.flatMap((r) => r.promotion?.verification?.recoveries ?? []),
          ]).size,
        },
      }
      return { data, summary }
    },
  })
  if (result.error || !result.data || result.isFetching)
    return (
      <Waiting
        error={result.isFetching ? undefined : result.error}
        retry={() => void result.refetch()}
      />
    )
  const { summary, data } = result.data
  return (
    <ExportDetails
      summary={summary}
      download={() => downloadJson(data, item.id + '-v' + item.version + '.json')}
    />
  )
}

export function EvidenceBar({ item, available }: { item: Requirement; available: boolean }) {
  const [visible, open] = useState(false)
  return (
    <div className="file-bar">
      {available ? (
        <>
          <div>
            <strong>交付档案</strong>
            <small>交付时已冻结 · 版本 {item.version}</small>
          </div>
          <button className="outline" type="button" onClick={() => open(true)}>
            查看档案
          </button>
          {visible && (
            <Modal title="交付档案" close={() => open(false)}>
              <Archive item={item} />
            </Modal>
          )}
        </>
      ) : (
        <small>该次交付未保存档案，仍可查阅原有记录。</small>
      )}
    </div>
  )
}
