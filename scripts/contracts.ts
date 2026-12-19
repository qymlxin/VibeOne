import { z } from 'zod'
import { memberAction } from '../packages/contracts/members.ts'
import { workloadQuery } from '../apps/server/workload-views.ts'
import { dependencyQuery } from '../apps/server/dependency-views.ts'
import { directoryList, issued, workloadResponse, dependencyResponse } from './member-responses.ts'
import { auditBatch, auditQuery } from '../packages/contracts/audit.ts'
import {
  iterationReport,
  iterationList,
  iterationBacklog,
  iterationQuery,
  backlogQuery,
} from '../packages/contracts/iterations.ts'
import { workerReport } from '../packages/contracts/worker-setup.ts'
import { ownershipPage, ownershipQuery } from '../packages/contracts/ownership.ts'
import { notificationPage, notificationQuery } from '../packages/contracts/notifications.ts'
import { flowReport, flowQuery } from '../packages/contracts/flow-schema.ts'
import { usageReport, usageQuery } from '../packages/contracts/usage-schema.ts'
import { readinessReport } from '../packages/contracts/readiness.ts'
import { linkQuery, linkedRequirements } from '../packages/contracts/links.ts'
import { replyPage, replyQuery } from '../packages/contracts/reply-page.ts'
import { feishuQuestionMenu, feishuQuestionQuery } from '../packages/contracts/feishu-questions.ts'
import { feedbackAction, feedbackReceipt, feedbackReport } from '../packages/contracts/feedback.ts'
import { connectionPlan } from '../packages/contracts/connections.ts'
import { setupTemplate } from '../packages/contracts/setup.ts'
import { deliveryEvidence } from '../packages/contracts/evidence.ts'
import {
  intakeDraftRequest,
  intakeDraftResponse,
  draftQuery,
  draftList,
  reviewedDraft,
  draftBrief,
} from '../packages/contracts/intake-drafts.ts'
import {
  ticketInput,
  ticketPreview,
  ticketHistoryQuery,
  ticketHistory,
} from '../packages/contracts/ticket-imports.ts'
import { draftInput } from '../apps/server/bot.ts'
import { envelope, report } from '../apps/server/builds.ts'
import { jiraIssue } from '../apps/server/jira.ts'
import { gitlabIssueNote } from '../apps/server/gitlab-note.ts'
import { gitlabIssue, gitlabOriginal, messageId, messageTime } from '../apps/server/gitlab.ts'
import { eventInput, issue, githubCommentEvent } from '../apps/server/channels.ts'
import { configuration, projectKey } from '../apps/server/config.ts'
import { incidentResponse } from '../packages/contracts/incident-response.ts'
import { alertPayload } from '../apps/server/incidents.ts'
import { receipt } from '../apps/server/releases.ts'
import { pageQuery } from '../apps/server/views.ts'
import { command, id, idempotencyKey, revision } from '../packages/contracts/commands.ts'

const json = 'application/json'
const structured = 'application/cloudevents+json'
function schema(input: z.ZodType) {
  const { $schema: _dialect, ...document } = z.toJSONSchema(input, { io: 'input' })
  return document
}
const generic = z.looseObject({})
const accepted = z.object({ id, duplicate: z.boolean() })
const applied = z.object({ id, version: z.int().positive().optional(), requirement: id.optional() })
const shapes = {
  Command: command,
  MemberAction: memberAction,
  MemberDirectory: directoryList,
  MemberResult: issued,
  WorkloadPage: workloadResponse,
  DependencyPage: dependencyResponse,
  ConnectionPlan: connectionPlan,
  FeedbackAction: feedbackAction,
  FeedbackReport: feedbackReport,
  FeedbackReceipt: feedbackReceipt,
  FeishuQuestionMenu: feishuQuestionMenu,
  SourceReplyPage: replyPage,
  RuntimePreviewRequest: revision,
  DeliveryEvidence: deliveryEvidence,
  LinkedRequirements: linkedRequirements,
  ReadinessReport: readinessReport,
  WorkerReport: workerReport,
  UsageReport: usageReport,
  AuditBatch: auditBatch,
  OwnershipPage: ownershipPage,
  NotificationPage: notificationPage,
  IterationList: iterationList,
  IterationReport: iterationReport,
  IterationBacklog: iterationBacklog,
  ProjectFlow: flowReport,
  DraftRequest: draftInput,
  DraftResult: z.union([reviewedDraft, draftBrief]),
  DraftList: draftList,
  DraftRecord: z.strictObject({ draft: reviewedDraft, entries: z.array(generic).min(1).max(30) }),
  IntakeDraftRequest: intakeDraftRequest,
  IntakeDraftResponse: intakeDraftResponse,
  Ticket: eventInput,
  TicketImportInput: ticketInput,
  TicketImportPreview: ticketPreview,
  TicketImportHistory: ticketHistory,
  GitHubIssues: issue,
  GitHubEvents: z.union([
    issue,
    githubCommentEvent,
    z.object({ zen: z.string(), hook_id: z.int().positive() }),
  ]),
  GitLabIssues: gitlabIssue,
  GitLabReplyOriginal: gitlabOriginal,
  GitLabEvents: z.union([gitlabIssue, gitlabIssueNote]),
  JiraCreated: jiraIssue,
  StructuredBuild: envelope,
  BinaryBuild: report,
  IncidentResponse: incidentResponse,
  AlertGroup: alertPayload,
  Receipt: receipt,
  Error: z.object({ code: z.string(), message: z.string(), request: z.string().optional() }),
  Status: z.object({ status: z.string() }),
  ProjectView: generic,
  Page: z.object({ items: z.array(generic), offset: z.int(), total: z.int() }),
  Applied: applied,
  IntakeResult: accepted,
  IssueResult: z.union([accepted, z.object({ ignored: z.literal(true) })]),
  BuildResult: accepted.extend({ status: z.string() }),
  AlertResults: z.array(accepted),
  ReceiptResult: z.object({
    id,
    version: z.int().optional(),
    requirement: id.optional(),
    duplicate: z.boolean().optional(),
  }),
}
type Shape = keyof typeof shapes
function content(entries: Record<string, Shape>) {
  return Object.fromEntries(
    Object.entries(entries).map(([mime, name]) => [
      mime,
      { schema: { $ref: '#/components/schemas/' + name } },
    ]),
  )
}
const bearer = (description: string) => ({ type: 'http', scheme: 'bearer', description })
const securitySchemes = {
  member: bearer('Personal project member key. Permissions depend on project membership.'),
  intake: bearer('Project intakeKey'),
  draftService: bearer('Dedicated company intake service credential. Outbound only.'),
  alerts: bearer('Project alertKey'),
  build: bearer('Project quality.key'),
  receipt: bearer('Environment receiptKey'),
  metrics: bearer('Project metricsKey'),
  audit: bearer('Read-only project auditKey'),
  jira: {
    type: 'apiKey',
    in: 'header',
    name: 'X-Hub-Signature',
    description:
      'sha256= followed by HMAC-SHA256 of the raw JSON body using the Jira Cloud webhook secret.',
  },
  gitlab: {
    type: 'apiKey',
    in: 'header',
    name: 'webhook-signature',
    description:
      'Standard Webhooks v1 with the GitLab signing token, webhook ID, timestamp and raw payload.',
  },
  github: {
    type: 'apiKey',
    in: 'header',
    name: 'X-Hub-Signature-256',
    description: 'sha256= followed by HMAC-SHA256 of the raw body using the GitHub webhook secret.',
  },
}
const header = (name: string, value: z.ZodType, required = true) => ({
  in: 'header',
  name,
  required,
  schema: schema(value),
})
function query(shape: z.ZodType = pageQuery) {
  const obj = schema(shape)
  return Object.entries(obj.properties ?? {}).map(([name, part]) => ({
    in: 'query',
    name,
    required: obj.required?.includes(name) ?? false,
    schema: part,
  }))
}
// One OpenAPI parameter per name. The selected view still governs which combinations are legal.
function byView(branches: readonly z.ZodType[]) {
  const groups = branches.map((branch) => query(branch))
  const names = new Set(groups.flatMap((group) => group.map((p) => p.name)))
  return [...names].map((name) => {
    const refs = groups.flatMap((group) => group.filter((p) => p.name === name))
    const distinct = new Map(refs.map((p) => [JSON.stringify(p.schema), p.schema]))
    return {
      in: 'query',
      name,
      required: refs.length === groups.length && refs.every((p) => p.required),
      schema: distinct.size === 1 ? refs[0]!.schema : { anyOf: [...distinct.values()] },
    }
  })
}

interface Operation {
  operationId: string
  summary: string
  description?: string
  auth: keyof typeof securitySchemes | null
  body?: Record<string, Shape>
  result: Shape | 'metrics'
  parameters?: object[]
}
function api(version: string) {
  const paths: Record<string, Record<string, object>> = {}
  function add(method: 'get' | 'post', path: string, options: Operation) {
    const { auth, body, result, parameters = [], ...metadata } = options
    const params = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
      name,
      in: 'path',
      required: true,
      schema: schema(name === 'project' ? projectKey : id),
    }))
    const output =
      result === 'metrics'
        ? { 'text/plain': { schema: { type: 'string' } } }
        : content({ [json]: result })
    const failure =
      auth === null
        ? { description: 'Not ready', content: content({ [json]: 'Status' }) }
        : { description: 'Request rejected or unsuccessful', content: content({ [json]: 'Error' }) }
    paths[path] ??= {}
    paths[path][method] = {
      ...metadata,
      parameters: [...params, ...parameters],
      security: auth ? [{ [auth]: [] }] : [],
      ...(body ? { requestBody: { required: true, content: content(body) } } : {}),
      responses: { '200': { description: 'Success', content: output }, default: failure },
    }
  }
  for (const name of ['healthz', 'readyz'])
    add('get', '/' + name, {
      operationId: name,
      summary: name === 'healthz' ? 'Check liveness' : 'Check storage readiness',
      auth: null,
      result: 'Status',
    })
  const p = '/api/projects/{project}/'
  const h = '/api/hooks/{project}/'
  add('get', p + 'members', {
    operationId: 'memberDirectory',
    summary: 'List project members and invitations as an administrator',
    description:
      'Requires administrator privileges. Identity sources are configuration, enterprise or a project-local invitation. A fixed account has version zero.',
    auth: 'member',
    result: 'MemberDirectory',
  })
  add('post', p + 'members', {
    operationId: 'changeMember',
    summary: 'Manage local members as a project administrator',
    description:
      'Requires local invitations and administrator privileges. Invitations require a new request UUID. Other actions require the current member version. An invitation or reset returns a one-time code. Do not log or cache the response. Only the original request can return the code.',
    auth: 'member',
    body: { [json]: 'MemberAction' },
    result: 'MemberResult',
  })
  add('get', p + 'workspace', {
    operationId: 'workspace',
    summary: 'Read project summary, capabilities and navigation counts',
    auth: 'member',
    result: 'ProjectView',
  })
  add('get', p + 'readiness', {
    operationId: 'readiness',
    summary: 'Read project delivery checks as an administrator. No external calls are made.',
    auth: 'member',
    result: 'ReadinessReport',
  })
  add('get', p + 'worker-setup', {
    operationId: 'workerSetup',
    summary:
      'Review allowed SDKs, worker presence and recent completed tasks as a project administrator',
    auth: 'member',
    result: 'WorkerReport',
  })
  add('get', p + 'flow', {
    operationId: 'projectFlow',
    summary:
      'View project delivery measures and one evidence page as a product member or administrator',
    description:
      'Choose 7, 30 or 90 UTC dates including today. Stage filters apply only to backlog, overdue and blocked scopes. Send offset in steps of 20 up to 1000000 and the current revision for later pages. On conflict restart at offset 0 without a revision. Durations are in milliseconds. Production attempts use receipt time when confirmed.',
    auth: 'member',
    parameters: Object.entries(flowQuery.shape).map(([name, field]) => ({
      in: 'query',
      name,
      required: false,
      schema: schema(field),
    })),
    result: 'ProjectFlow',
  })
  add('get', p + 'usage', {
    operationId: 'usage',
    summary: 'Read aggregated UTC role starts and reported SDK tokens as an administrator',
    auth: 'member',
    parameters: [
      { in: 'query', name: 'days', required: false, schema: schema(usageQuery.shape.days) },
    ],
    result: 'UsageReport',
  })
  for (const [endpoint, auth, operationId] of [
    [p + 'audit-export', 'member', 'exportAudit'],
    ['/api/audit/{project}', 'audit', 'collectAudit'],
  ] as const) {
    add('get', endpoint, {
      operationId,
      auth,
      summary:
        auth === 'member'
          ? 'Export a bounded project audit interval as an administrator'
          : 'Collect minimal audit events using a dedicated project key',
      description:
        'Ascending by project sequence. Pass tail=1 alone for the last batch or after=0 to start. Persist cursor as after and reuse through until more is false. Limits are 1 to 500. Reconcile invalidated positions on HTTP 409.',
      parameters: query(auditQuery),
      result: 'AuditBatch',
    })
  }
  add('get', p + 'ownership', {
    operationId: 'ownedWork',
    summary: 'Inspect open assignments as a product member or administrator',
    description:
      'Pass a member or a requirement ID, never both. Omit both for missing or incompatible assignments. Count and offset refer to requirements.',
    auth: 'member',
    parameters: query(ownershipQuery),
    result: 'OwnershipPage',
  })
  add('get', p + 'notifications', {
    operationId: 'notifications',
    summary: 'Read a page of personal notifications and the observed read boundary',
    auth: 'member',
    parameters: query(notificationQuery),
    result: 'NotificationPage',
  })
  add('get', p + 'iterations', {
    operationId: 'iterations',
    summary: 'Read open and historical iteration schedules in this project',
    auth: 'member',
    parameters: query(iterationQuery),
    result: 'IterationList',
  })
  add('get', p + 'iterations/backlog', {
    operationId: 'iterationBacklog',
    summary: 'Search unfinished requirements outside all open iterations',
    auth: 'member',
    parameters: query(backlogQuery),
    result: 'IterationBacklog',
  })
  add('get', p + 'iterations/{id}', {
    operationId: 'iteration',
    summary: 'Review current iteration scope or its immutable closure report',
    auth: 'member',
    result: 'IterationReport',
  })
  add('get', p + 'iterations/{id}/workload', {
    operationId: 'iterationWorkload',
    summary: 'Inspect open assignments or a saved iteration workload',
    description:
      'For view=members the scope defaults to assigned and also accepts all, over or handover. For view=tasks the scope defaults to all. Only tasks accept owner, except with scope=unsplit. Limit 12 rows. Keep the returned stamp for optimistic capacity edits. Earlier closures without a snapshot cannot be reconstructed.',
    auth: 'member',
    parameters: byView(workloadQuery.options),
    result: 'WorkloadPage',
  })
  add('get', p + 'queue', {
    operationId: 'queue',
    summary: 'Read a page from a project queue',
    auth: 'member',
    parameters: query(),
    result: 'Page',
  })
  add('get', p + 'incidents/{id}/review', {
    operationId: 'incidentReview',
    summary: 'Read the incident, response log, review history and corrective actions',
    description:
      'Commands use the version shown on incident. Progress and handoff preserve the original acknowledgment and resolution.',
    auth: 'member',
    result: 'IncidentResponse',
  })
  add('get', p + 'requirements/{id}', {
    operationId: 'requirement',
    summary: 'Read a requirement with linked delivery evidence',
    auth: 'member',
    result: 'ProjectView',
  })
  add('get', p + 'requirements/{id}/dependencies', {
    operationId: 'requirementDependencies',
    summary: 'Inspect prerequisite history or search eligible candidates',
    description:
      'Project members may read view=history with offset. Only product members and administrators may request view=candidates on an editable requirement. Only candidates accept q. Limit 12 rows. Active links appear in the requirement detail.',
    auth: 'member',
    parameters: byView(dependencyQuery.options),
    result: 'DependencyPage',
  })
  add('get', p + 'requirements/{id}/links', {
    operationId: 'links',
    summary: 'List related requirements from changes or incident follow-ups',
    auth: 'member',
    result: 'LinkedRequirements',
    parameters: [
      { in: 'query', name: 'offset', required: false, schema: schema(linkQuery.shape.offset) },
    ],
  })
  add('get', p + 'requirements/{id}/evidence', {
    operationId: 'deliveryEvidence',
    summary: 'Read the frozen delivery snapshot and its SHA-256 checksum',
    description:
      'Hash the UTF-8 bytes of compact JSON.stringify(snapshot) in returned property order. A delivery without a saved snapshot returns 404.',
    auth: 'member',
    result: 'DeliveryEvidence',
  })
  add('get', p + 'runs/{id}', {
    operationId: 'run',
    summary: 'Read an agent run with its result',
    auth: 'member',
    result: 'ProjectView',
  })
  add('post', p + 'commands', {
    operationId: 'executeCommand',
    summary: 'Apply one project command',
    description:
      'Replay the same payload and key after an ambiguous network failure. A stale version or a reused key with a different payload conflicts.',
    auth: 'member',
    parameters: [header('Idempotency-Key', idempotencyKey)],
    body: { [json]: 'Command' },
    result: 'Applied',
  })
  add('post', p + 'ticket-imports/preview', {
    operationId: 'previewTicketImport',
    summary: 'Review mapped historical tickets without writing to the inbox',
    description:
      'Product staff or administrators only. Submit up to 200 mapped rows in increasing source line order (448 KiB of canonical JSON). A token is returned only when new items can be added without conflicts. Use import.tickets with the same rows and token after confirmation.',
    auth: 'member',
    body: { [json]: 'TicketImportInput' },
    result: 'TicketImportPreview',
  })
  add('get', p + 'ticket-imports', {
    operationId: 'ticketImports',
    summary:
      'List successful import receipts for project product staff and administrators, 20 per page',
    description:
      'Read the inbox with kind=intake and batch set to the receipt id to see the added rows.',
    auth: 'member',
    parameters: query(ticketHistoryQuery),
    result: 'TicketImportHistory',
  })
  add('post', p + 'draft', {
    operationId: 'draft',
    summary: 'Send selected pending items to the configured intake bot for a draft',
    auth: 'member',
    description:
      'Use the workspace draftTarget.revision and the displayed intake versions in order. Supply a new request UUID for each confirmation. A repeat of that request never dispatches again. To limit the outgoing copies, specify excerpts for all items and check the exact reviewed array digest. The items-only form is limited to legacy cloud services, with no replay protection or retained draft.',
    body: { [json]: 'DraftRequest' },
    result: 'DraftResult',
  })
  add('get', p + 'drafts', {
    operationId: 'myDrafts',
    summary: 'List personal intake drafts for product staff, in pages of 20',
    auth: 'member',
    parameters: [
      { in: 'query', name: 'offset', required: false, schema: schema(draftQuery.shape.offset) },
    ],
    result: 'DraftList',
  })
  add('get', p + 'drafts/{id}', {
    operationId: 'readDraft',
    summary: 'Read one private draft or the original draft adopted in a requirement',
    auth: 'member',
    result: 'DraftRecord',
  })
  add('get', p + 'source-replies', {
    operationId: 'sourceReplies',
    summary: 'Review verified business replies as a product member or administrator',
    description:
      'Ten records per page in reverse local update order. Filter by the current requirement of the source message. The optional Feishu direct object shows the public parent question. Pending replies require a versioned human decision through commands.',
    auth: 'member',
    parameters: Object.entries(replyQuery.shape).map(([name, field]) => ({
      in: 'query',
      name,
      required: false,
      schema: schema(field),
    })),
    result: 'SourceReplyPage',
  })
  add('get', p + 'requirements/{id}/feedback', {
    operationId: 'feedbackDesk',
    summary: 'Review eligible business recipients and progress messages as product staff',
    auth: 'member',
    result: 'FeedbackReport',
  })
  add('get', p + 'requirements/{id}/feedback/questions', {
    operationId: 'feishuQuestions',
    summary: 'Review fixed public questions for one verified Feishu source',
    description:
      'Product staff or administrators only. Use the source returned by feedbackDesk when canAsk is true. The internal question stays local. Only the exact message in the chosen option may be sent.',
    auth: 'member',
    parameters: [
      {
        in: 'query',
        name: 'source',
        required: true,
        schema: schema(feishuQuestionQuery.shape.source),
      },
    ],
    result: 'FeishuQuestionMenu',
  })
  add('post', p + 'requirements/{id}/feedback', {
    operationId: 'performFeedback',
    summary: 'Confirm a single reviewed reply or reconcile an uncertain receipt',
    description:
      'For action ask, use one current Feishu question option and confirmed=true after checking its public wording and audience. The server composes the fixed text. A provider acknowledgement without direct reply evidence cannot establish correspondence.',
    auth: 'member',
    body: { [json]: 'FeedbackAction' },
    result: 'FeedbackReceipt',
  })
  add('get', p + 'connections', {
    operationId: 'installedConnections',
    summary: 'List registered connector IDs and types as a project administrator',
    auth: 'member',
    result: 'ProjectView',
  })
  add('post', p + 'connections/preview', {
    operationId: 'previewConnections',
    summary: 'Validate proposed changes offline as a project administrator',
    auth: 'member',
    result: 'ProjectView',
    body: { [json]: 'ConnectionPlan' },
  })
  add('post', p + 'probes/{id}/preview', {
    operationId: 'previewRuntime',
    summary: 'Verify the active version and the approved candidate for a release',
    auth: 'member',
    body: { [json]: 'RuntimePreviewRequest' },
    result: 'ProjectView',
  })
  add('post', p + 'probes/{id}', {
    operationId: 'probe',
    summary: 'Run a preconfigured resource check',
    auth: 'member',
    result: 'ProjectView',
  })
  add('post', p + 'deliveries/{id}/retry', {
    operationId: 'retrySubscription',
    summary: 'Retry a failed or held subscriber delivery as administrator',
    auth: 'member',
    result: 'Applied',
  })
  add('post', h + 'intake', {
    operationId: 'acceptTicket',
    summary: 'Receive a structured CloudEvent from a ticket source',
    auth: 'intake',
    body: { [structured]: 'Ticket', [json]: 'Ticket' },
    result: 'IntakeResult',
  })
  add('post', h + 'github', {
    operationId: 'acceptGitHubIssues',
    summary: 'Receive signed GitHub issues and optional human issue comments',
    description:
      'Use issues opened or reopened. When replies are enabled, issue_comment created requires a bound original, repository ID and a trusted author. Signed ping requests are also acknowledged.',
    auth: 'github',
    body: { [json]: 'GitHubEvents' },
    parameters: [header('X-GitHub-Event', z.enum(['issues', 'issue_comment', 'ping']))],
    result: 'IssueResult',
  })
  add('post', h + 'jira', {
    operationId: 'acceptJiraCreated',
    summary: 'Receive labeled Jira Cloud issues on creation',
    description:
      'Signed project, key and site must match. A labeled creation must explicitly carry issue.fields.security set to null. A missing field returns 422 jira_security_missing. Events outside the creation subscription, without the configured label or with an issue security level are ignored.',
    auth: 'jira',
    body: { [json]: 'JiraCreated' },
    result: 'IssueResult',
  })
  add('post', h + 'gitlab', {
    operationId: 'acceptGitLabIssues',
    summary: 'Receive non-confidential GitLab issues for one configured project',
    description:
      'Open and reopen events can enter intake. Optional reply review requires a fresh Issue Hook matching GitLabReplyOriginal followed by a signed Note Hook for a new top-level text comment. Both require the exact event header. VibeOne verifies current metadata with one same-origin GraphQL query. Unverified comments are ignored. A busy or unavailable verifier may return 429 or 503.',
    auth: 'gitlab',
    body: { [json]: 'GitLabEvents' },
    parameters: [
      header('webhook-id', messageId),
      header('webhook-timestamp', messageTime),
      header('X-Gitlab-Event', z.enum(['Issue Hook', 'Note Hook']), false),
    ],
    result: 'IssueResult',
  })
  add('post', h + 'builds', {
    operationId: 'acceptBuild',
    summary: 'Record CDEvents 0.5.0 build.finished for the exact development version',
    description:
      'For application/json supply all six ce-* headers. Both modes require matching CloudEvents and CDEvents metadata. When merge verification is enabled, supply the positive PR number or MR IID in customData.change and the final merge commit. Use a new event ID to repeat an incomplete check.',
    auth: 'build',
    body: { [structured]: 'StructuredBuild', [json]: 'BinaryBuild' },
    parameters: ['id', 'specversion', 'type', 'source', 'time', 'subject'].map((n) =>
      header('ce-' + n, z.string(), false),
    ),
    result: 'BuildResult',
  })
  add('post', h + 'alerts', {
    operationId: 'acceptAlerts',
    summary: 'Receive an Alertmanager v4 group',
    auth: 'alerts',
    body: { [json]: 'AlertGroup' },
    result: 'AlertResults',
  })
  add('post', h + 'receipts/{id}', {
    operationId: 'acceptReceipt',
    summary: 'Confirm deployment or rollback in environment {id}',
    auth: 'receipt',
    body: { [json]: 'Receipt' },
    result: 'ReceiptResult',
  })
  add('get', '/api/metrics/{project}', {
    operationId: 'metrics',
    summary: 'Scrape project gauges in Prometheus text format 0.0.4',
    auth: 'metrics',
    result: 'metrics',
  })
  return {
    openapi: '3.1.1',
    info: {
      title: 'VibeOne delivery API',
      version,
      description:
        'Member keys and dedicated integration credentials. The request schemas describe input structure. Runtime checks also apply. Projection responses are summarized. Browser sessions and worker leases are private.',
    },
    paths,
    webhooks: {
      intakeDraft: {
        post: {
          operationId: 'suggestIntakeDraft',
          summary: 'Propose a draft for explicitly selected business messages',
          description:
            'Outbound to the approved HTTPS service. Echo the request UUID. Return only plain text suggestions and optional 1-based original message references. No redirect, streaming or automatic retry. Reply within 45 seconds and 256 KiB.',
          security: [{ draftService: [] }],
          requestBody: { required: true, content: content({ [json]: 'IntakeDraftRequest' }) },
          responses: {
            '200': {
              description: 'Draft awaiting human review',
              content: content({ [json]: 'IntakeDraftResponse' }),
            },
            default: { description: 'No draft. Body ignored.' },
          },
        },
      },
    },
    components: {
      securitySchemes,
      schemas: Object.fromEntries(
        Object.entries(shapes).map(([name, value]) => [name, schema(value)]),
      ),
    },
  }
}
export function contracts(version: string) {
  return {
    'setup.schema.json': z.toJSONSchema(setupTemplate, { io: 'input' }),
    'project.schema.json': z.toJSONSchema(configuration, { io: 'input' }),
    'command.schema.json': z.toJSONSchema(command, { io: 'input' }),
    'openapi.json': api(version),
  }
}
