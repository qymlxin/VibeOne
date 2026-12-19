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
  GitBranch,
  GitPullRequest,
  HardDrive,
  Inbox,
  ListChecks,
  MessageSquare,
  Radio,
  Rocket,
  ScrollText,
  Server,
  ShieldCheck,
  Webhook,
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
import { ConnectionView } from './connection-view.tsx'

const icons: Record<string, LucideIcon> = {
  feishu: MessageSquare,
  dingtalk: Inbox,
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
  promotion: GitBranch,
  http: Activity,
  node: HardDrive,
  postgres: Database,
  prometheus: ChartSpline,
  loki: ScrollText,
  alerts: BellRing,
  metrics: Radio,
  subscription: Webhook,
}
const templates = catalog.map((t) => ({ ...t, icon: icons[t.kind] ?? Webhook }))
export function Connections() {
  const { url, connectionDrafts } = useApp()
  const result = useEndpoint<ConnectionInventory>('/connections')
  const source = result.data
  if (!source) return <Waiting error={result.error} retry={result.refetch} />
  const filename = source.project + '.connections.json'
  return (
    <ConnectionView
      key={source.revision}
      project={source.project}
      templates={templates}
      installed={source.installed}
      Modal={Modal}
      initial={connectionDrafts.get(source.revision)}
      remember={(rows) => connectionDrafts.set(source.revision, rows)}
      prepare={draft}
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
  )
}
