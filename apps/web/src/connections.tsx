import {
  Activity,
  BellRing,
  Bot,
  Boxes,
  ChartSpline,
  ClipboardList,
  Cloud,
  CloudCog,
  Container,
  Database,
  FileBadge,
  Globe,
  GitBranch,
  GitPullRequest,
  HardDrive,
  Inbox,
  ListChecks,
  Network,
  Layers,
  MessageSquare,
  Radio,
  Rocket,
  ScrollText,
  Server,
  ShieldCheck,
  Webhook,
  Search,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { catalog } from '../../../packages/contracts/catalog.ts'
import {
  draft,
  makePlan,
  restorePlan,
  type ConnectionInventory,
  type PlanReview,
} from '../../../packages/contracts/connections.ts'
import { useApp, useEndpoint, request } from './api.ts'
import { Modal, Waiting } from './ui.tsx'
import { downloadJson } from './download.ts'
import { useState } from 'react'
import { PlanTarget } from './plan-target.tsx'
import { assessTraffic } from '../../../packages/contracts/gateway-reference.ts'
import { ReceiverLauncher } from './receiver-view.tsx'
import { checkReceiver, prepareReceiver } from '../../../packages/contracts/receiver-plan.ts'
import { ConnectionView } from './connection-view.tsx'

const icons: Record<string, LucideIcon> = {
  feishu: MessageSquare,
  dingtalk: Inbox,
  wecom: MessageSquare,
  github: GitBranch,
  gitlab: GitPullRequest,
  jira: ClipboardList,
  intake: Cloud,
  bot: Bot,
  runner: CloudCog,
  security: ShieldCheck,
  quality: ListChecks,
  webhook: Rocket,
  manual: Boxes,
  runtime: Server,
  kubernetes: Container,
  kubeobject: Boxes,
  promotion: GitBranch,
  http: Activity,
  tls: FileBadge,
  dns: Globe,
  monitor: Activity,
  dependency: Network,
  node: HardDrive,
  postgres: Database,
  mysql: Database,
  redis: Layers,
  search: Search,
  tempo: Workflow,
  prometheus: ChartSpline,
  loki: ScrollText,
  alerts: BellRing,
  metrics: Radio,
  audit: ScrollText,
  subscription: Webhook,
}
const templates = catalog.map((t) => ({ ...t, icon: icons[t.kind] ?? Webhook }))
export function Connections() {
  const { url, connectionDrafts, current: route, ws } = useApp()
  const result = useEndpoint<ConnectionInventory>('/connections')
  const [project, choose] = useState<string>()
  const current = result.data
  if (!current) return <Waiting error={result.error} retry={result.refetch} />
  const source: ConnectionInventory = project
    ? { project, revision: 'new', installed: [] }
    : current
  const slot = source.project + '/' + source.revision
  const filename = source.project + '.connections.json'
  return (
    <>
      <PlanTarget Modal={Modal} current={current.project} project={project} choose={choose} />
      <ConnectionView
        key={slot}
        focusKind={route.id}
        project={source.project}
        templates={project ? templates.filter((t) => t.kind !== 'security') : templates}
        installed={source.installed}
        Modal={Modal}
        initial={connectionDrafts.get(slot)}
        remember={(rows) => connectionDrafts.set(slot, rows)}
        prepare={draft}
        extra={(insert, list) => {
          const staged = list.find((x) => x.kind === 'quality')
          const quality = staged
            ? staged.action === 'remove'
              ? undefined
              : staged.values.package
            : source.ciPackage
          return (
            <ReceiverLauncher
              Modal={Modal}
              project={source.project}
              workspace={project ? '' : location.origin}
              quality={quality}
              assess={(template) =>
                assessTraffic(template, project ? [] : ws.environments, project ? [] : ws.resources)
              }
              inspect={(data) => {
                checkReceiver(data, quality)
              }}
              prepare={(data) => prepareReceiver(data, quality)}
              insert={insert}
            />
          )
        }}
        review={(ops) => request<PlanReview>(url + '/connections/preview', makePlan(source, ops))}
        restore={(text) => restorePlan(source, text)}
        save={(ops) =>
          downloadJson(
            new TextEncoder().encode(JSON.stringify(makePlan(source, ops), null, 2) + '\n'),
            filename,
          )
        }
        commands={
          'npm run connections -- plan --dir .vibeone/' + source.project + ' --from ./' + filename
        }
      />
    </>
  )
}
