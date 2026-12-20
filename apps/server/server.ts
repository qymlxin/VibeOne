import Fastify, { type FastifyRequest } from 'fastify'
import cookies from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import staticFiles from '@fastify/static'
import { z } from 'zod'
import { linkQuery } from '../../packages/contracts/links.ts'
import { idempotencyKey, revision } from '../../packages/contracts/commands.ts'
import { beat, finish, poll } from '../../packages/contracts/runner.ts'
import { type Config, getProject, authorize } from './config.ts'
import { secureAccess, machine, parameter, projectId } from './auth.ts'
import { type Store } from './store.ts'
import { readEvidence } from './evidence.ts'
import { readReworkProof } from './rework.ts'
import { readAcceptanceProof } from './task-proof.ts'
import { executeCommand } from './commands.ts'
import { Problem, requireThat } from './errors.ts'
import { Runs } from './runs.ts'
import { Pipelines, receipt, confirm } from './releases.ts'
import { notificationQuery } from '../../packages/contracts/notifications.ts'
import { ownedWork } from './ownership.ts'
import { notifications } from './notifications.ts'
import { iterationQuery, backlogQuery } from '../../packages/contracts/iterations.ts'
import { dependencyQuery, dependencyPage } from './dependency-views.ts'
import { availableWork, iterationDetails, iterationPage } from './iteration-views.ts'
import { workloadPage, workloadQuery } from './workload-views.ts'
import { sourceReplies } from './source-replies.ts'
import { questionMenu } from './feishu-questions.ts'
import { feedbackDesk, performFeedback } from './feedback.ts'
import { poster } from './feedback-post.ts'
import { Plugins } from './plugins.ts'
import { installedConnections, previewConnections } from './connections.ts'
import { Monitors } from './monitor.ts'
import { Probes } from './probes.ts'
import { ChatConnections } from './chat.ts'
import { draftList, readDraft } from './draft-receipts.ts'
import { draftQuery } from '../../packages/contracts/intake-drafts.ts'
import { draftFromIntake } from './bot.ts'
import { receiveVerified } from './return-address.ts'
import { receive } from './intake.ts'
import { previewTickets, ticketImports } from './ticket-imports.ts'
import { gitlab } from './gitlab.ts'
import { gitlabNote } from './gitlab-note.ts'
import { gitlabReplies } from './gitlab-replies.ts'
import { jira } from './jira.ts'
import { receiveReply } from './reply-thread.ts'
import { cloudEvent, github, githubComment } from './channels.ts'
import { receiveBuild, parseBuild } from './builds.ts'
import { readiness } from './readiness.ts'
import { flow } from './flow.ts'
import { usage } from './usage.ts'
import { workerSetup, workerPolicy } from './worker-setup.ts'
import { exportAudit } from './audit-export.ts'
import { metrics } from './metrics.ts'
import { incidentSnapshot } from './incident-review.ts'
import { acceptAlerts } from './incidents.ts'
import { detail, links, pageQuery, page, workspace } from './views.ts'

export interface ServerOptions {
  config: Config
  store: Store
  origin: string
  demo?: boolean
  publicDir?: string
  background?: boolean
  feedbackHttp?: typeof fetch
  gitlabReadHttp?: typeof fetch
  mergeHttp?: typeof fetch
  draftHttp?: typeof fetch
}
export async function createServer(options: ServerOptions) {
  const { config, store, origin, publicDir, demo = false, background = false } = options
  const app = Fastify({
    logger: false,
    bodyLimit: 512 * 1024,
    requestTimeout: 60_000,
    connectionTimeout: 65_000,
  })
  await app.register(cookies)
  let bucket: (req: FastifyRequest) => string = (req) => req.ip
  await app.register(rateLimit, {
    max: 600,
    timeWindow: 60_000,
    // Keep module, font and stylesheet loads out of the project's API allowance.
    keyGenerator: (req) => (req.routeOptions.url === '/*' ? 'static/' : '') + bucket(req),
  })
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        connectSrc: ["'self'"],
        upgradeInsecureRequests: origin.startsWith('https:') ? [] : null,
      },
    },
    hsts: origin.startsWith('https:'),
    referrerPolicy: { policy: 'no-referrer' },
  })
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof Problem)
      return reply.code(error.statusCode).send({ code: error.code, message: error.message })
    if (error instanceof z.ZodError) {
      const fields = error.issues
        .map((i) => i.path.join('.'))
        .filter(Boolean)
        .slice(0, 5)
      return reply.code(400).send({
        code: 'invalid_input',
        message: '请核对必填项、格式与长度' + (fields.length ? ' · ' + fields.join('，') : ''),
      })
    }
    const status =
      (error as { statusCode?: number })?.statusCode ?? (error instanceof SyntaxError ? 400 : 500)
    if (status >= 400 && status < 500)
      return reply.code(status).send({
        code: 'bad_request',
        message: status === 429 ? '请求过于频繁，请稍后重试' : '请求格式无效',
      })
    console.error('Service error', req.id, req.routeOptions.url, (error as Error)?.name)
    return reply
      .code(500)
      .send({ code: 'internal', message: '操作失败，请稍后重试', request: req.id })
  })
  app.setNotFoundHandler(async (_req, reply) =>
    reply.code(404).send({ code: 'not_found', message: '未找到资源' }),
  )
  const { context: sessions, rateKey } = secureAccess(app, config, store, origin, demo)
  bucket = rateKey
  const runs = new Runs(store),
    chat = new ChatConnections(),
    plugins = new Plugins(config, store),
    probes = new Probes(),
    pipelines = new Pipelines(config, store)
  const probeOptions = { config: { rateLimit: false as const } }
  app.get('/healthz', probeOptions, async () => ({ status: 'ok' }))
  app.get('/readyz', probeOptions, async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    try {
      store.db.prepare('SELECT seq FROM audit ORDER BY seq DESC LIMIT 1').get()
      return { status: 'ready' }
    } catch {
      return reply.code(503).send({ status: 'unavailable' })
    }
  })
  const base = '/api/projects/:project'
  app.get(
    base + '/readiness',
    { config: { rateLimit: { max: 30, timeWindow: 60000 } } },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      return readiness(sessions(req), { config, origin, demo, runs, chat })
    },
  )
  app.get(
    base + '/worker-setup',
    { config: { rateLimit: { max: 30, timeWindow: 60000 } } },
    async (req) => workerSetup(sessions(req), runs, origin, demo),
  )
  app.get(
    base + '/flow',
    { config: { rateLimit: { max: 30, timeWindow: 60000 } } },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      return flow(sessions(req), req.query, demo)
    },
  )
  app.get(
    base + '/usage',
    { config: { rateLimit: { max: 30, timeWindow: 60000 } } },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      return usage(sessions(req), req.query, demo)
    },
  )
  app.get(
    base + '/audit-export',
    { config: { rateLimit: { max: 30, timeWindow: 60000 } } },
    async (req) => {
      const { member, project } = sessions(req)
      authorize(member, 'admin')
      return exportAudit(store, project.id, req.query)
    },
  )
  app.get(base + '/connections', async (req) => installedConnections(sessions(req)))
  app.post(
    base + '/connections/preview',
    { bodyLimit: 262144, config: { rateLimit: { max: 30, timeWindow: 60000 } } },
    async (req) => previewConnections(sessions(req), req.body),
  )
  app.get(
    base + '/ownership',
    { config: { rateLimit: { max: 60, timeWindow: 60000 } } },
    async (req) => ownedWork(sessions(req), req.query),
  )
  app.get(base + '/notifications', async (req) =>
    notifications(sessions(req), notificationQuery.parse(req.query)),
  )
  app.get(base + '/iterations', async (req) =>
    iterationPage(sessions(req), iterationQuery.parse(req.query)),
  )
  app.get(base + '/iterations/backlog', async (req) =>
    availableWork(sessions(req), backlogQuery.parse(req.query)),
  )
  app.get(base + '/iterations/:id', async (req) => iterationDetails(sessions(req), parameter(req)))
  app.get(base + '/iterations/:id/workload', async (req) =>
    workloadPage(sessions(req), parameter(req), workloadQuery.parse(req.query)),
  )
  app.get(base + '/workspace', async (req) => workspace(sessions(req), runs, chat))
  app.get(base + '/queue', async (req) => page(sessions(req), pageQuery.parse(req.query)))
  app.get(base + '/incidents/:id/review', async (req) =>
    incidentSnapshot(sessions(req), parameter(req)),
  )
  app.get(base + '/requirements/:id', async (req) => detail(sessions(req), parameter(req)))
  app.get(
    base + '/source-replies',
    { config: { rateLimit: { max: 60, timeWindow: 60000 } } },
    async (req) => sourceReplies(sessions(req), req.query),
  )
  app.get(
    base + '/requirements/:id/feedback/questions',
    { config: { rateLimit: { max: 60, timeWindow: 60000 } } },
    async (req) => questionMenu(sessions(req), parameter(req), req.query),
  )
  const postFeedback = poster(config, options.feedbackHttp)
  app.get(base + '/requirements/:id/feedback', async (req) =>
    feedbackDesk(sessions(req), parameter(req)),
  )
  app.post(
    base + '/requirements/:id/feedback',
    { bodyLimit: 4096, config: { rateLimit: { max: 12, timeWindow: 60000 } } },
    async (req) => performFeedback(sessions(req), parameter(req), req.body, postFeedback),
  )
  app.get(base + '/requirements/:id/dependencies', async (req) =>
    dependencyPage(sessions(req), parameter(req), dependencyQuery.parse(req.query)),
  )
  app.get(base + '/requirements/:id/links', async (req) => {
    const ctx = sessions(req),
      id = parameter(req)
    store.get(ctx.project.id, 'requirement', id)
    return links(ctx, id, linkQuery.parse(req.query).offset)
  })
  app.get(
    base + '/requirements/:id/acceptance/:revision/:task',
    { config: { rateLimit: { max: 120, timeWindow: 60000 } } },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      return readAcceptanceProof(sessions(req), req.params)
    },
  )
  app.get(
    base + '/requirements/:id/rework/:revision/:task',
    { config: { rateLimit: { max: 120, timeWindow: 60000 } } },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      return readReworkProof(sessions(req), req.params)
    },
  )
  app.get(base + '/requirements/:id/evidence', async (req) =>
    readEvidence(sessions(req), parameter(req)),
  )
  app.get(base + '/runs/:id', async (req) => {
    const ctx = sessions(req)
    return store.get(ctx.project.id, 'run', parameter(req))
  })
  app.post(base + '/commands', async (req) => {
    const ctx = sessions(req)
    const key = idempotencyKey.parse(req.headers['idempotency-key'])
    return executeCommand(ctx, runs, key, req.body)
  })
  app.post(
    base + '/probes/:id',
    { config: { rateLimit: { max: 60, timeWindow: 60_000 } } },
    async (req) => {
      const ctx = sessions(req)
      const id = parameter(req)
      const resource = ctx.project.resources.find((item) => item.id === id)
      if (
        resource?.type === 'tls' ||
        resource?.type === 'dns' ||
        resource?.type === 'kubeobject' ||
        resource?.type === 'prometheus' ||
        (resource?.type === 'node' && resource.capacity) ||
        (resource?.type === 'http' && resource.acceptance)
      ) {
        const empty = z.strictObject({})
        empty.parse(req.query)
        empty.optional().parse(req.body)
      }
      return probes.run(ctx, config, id)
    },
  )
  app.post(
    base + '/probes/:id/preview',
    { config: { rateLimit: { max: 20, timeWindow: 60000 } } },
    async (req) => probes.run(sessions(req), config, parameter(req), revision.parse(req.body)),
  )
  app.post(
    base + '/ticket-imports/preview',
    { config: { rateLimit: { max: 30, timeWindow: 60_000 } } },
    async (req) => previewTickets(sessions(req), req.body),
  )
  app.get(base + '/ticket-imports', async (req) => ticketImports(sessions(req), req.query))
  app.post(
    base + '/draft',
    { config: { rateLimit: { max: 12, timeWindow: 60_000 } } },
    async (req) => draftFromIntake(sessions(req), config, req.body, options.draftHttp),
  )
  app.get(base + '/drafts', async (req) =>
    draftList(sessions(req), draftQuery.parse(req.query).offset),
  )
  app.get(base + '/drafts/:id', async (req) => readDraft(sessions(req), parameter(req)))
  app.post(base + '/deliveries/:id/retry', async (req) => {
    const { member, project } = sessions(req)
    authorize(member, 'admin')
    const id = parameter(req)
    store.atomic(() => {
      plugins.retry(project.id, id)
      store.event(project.id, member, {
        type: 'plugin.retry',
        subject: id,
        note: '手动重试订阅投递',
      })
    })
    return { id }
  })
  await app.register(async (machineApi) => {
    machineApi.addContentTypeParser(
      'application/cloudevents+json',
      { parseAs: 'string' },
      machineApi.getDefaultJsonParser('error', 'error'),
    )
    machineApi.get(
      '/api/audit/:project',
      { config: { rateLimit: { max: 90, timeWindow: 60000 } } },
      async (req) => {
        const p = getProject(config, projectId(req))
        machine(req, config, p.auditKey)
        return exportAudit(store, p.id, req.query)
      },
    )
    machineApi.get('/api/metrics/:project', async (req, reply) => {
      const p = getProject(config, projectId(req))
      machine(req, config, p.metricsKey)
      return reply.type('text/plain; version=0.0.4; charset=utf-8').send(metrics(store, p, runs))
    })
    machineApi.post('/api/hooks/:project/intake', async (req) => {
      const p = getProject(config, projectId(req))
      machine(req, config, p.intakeKey)
      return store.atomic(() => receive(store, p.id, cloudEvent(req.body)))
    })
    machineApi.post('/api/hooks/:project/builds', async (req) => {
      const p = getProject(config, projectId(req))
      machine(req, config, p.quality?.key)
      return receiveBuild(store, p, parseBuild(req.body, req.headers), config, options.mergeHttp)
    })
    machineApi.post('/api/hooks/:project/alerts', async (req) => {
      const p = getProject(config, projectId(req))
      machine(req, config, p.alertKey)
      return acceptAlerts(store, p, req.body)
    })
    machineApi.post('/api/hooks/:project/receipts/:id', async (req) => {
      const project = getProject(config, projectId(req)),
        env = parameter(req)
      const target = project.environments.find((t) => t.id === env)
      machine(req, config, target?.delivery === 'webhook' ? target.receiptKey : undefined)
      return confirm(store, project, env, receipt.parse(req.body))
    })
    const worker = '/api/runners/:project/'
    machineApi.get(
      worker + 'check',
      { config: { rateLimit: { max: 30, timeWindow: 60000 } } },
      async (req) => {
        const p = getProject(config, projectId(req))
        machine(req, config, p.runnerKey)
        return workerPolicy(p, origin)
      },
    )
    machineApi.post(worker + 'poll', async (req) => {
      const p = getProject(config, projectId(req))
      machine(req, config, p.runnerKey)
      const data = poll.parse(req.body)
      if (data.readOnly !== undefined) {
        const policy = workerPolicy(p, origin)
        requireThat(
          data.readOnly === policy.readOnly &&
            data.engines.every((e) => policy.engines.includes(e)),
          '执行器方案与项目策略不一致，请重新核对',
          409,
          'worker_policy_changed',
        )
      }
      return runs.claim(p, data.instance, data.engines)
    })
    machineApi.post(worker + 'heartbeat', async (req) => {
      const p = getProject(config, projectId(req))
      machine(req, config, p.runnerKey)
      return runs.heartbeat(p.id, beat.parse(req.body))
    })
    machineApi.post(worker + 'finish', async (req) => {
      const p = getProject(config, projectId(req))
      machine(req, config, p.runnerKey)
      return runs.finish(p, finish.parse(req.body))
    })
  })
  await app.register(async (issueApi) => {
    issueApi.removeContentTypeParser('application/json')
    issueApi.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, bytes, done) =>
      done(null, bytes),
    )
    issueApi.post('/api/hooks/:project/jira', async (req) => {
      const p = getProject(config, projectId(req))
      requireThat(p.jira && Buffer.isBuffer(req.body), '未配置 Jira 收件或请求格式不正确', 400)
      const entry = jira(
        req.body,
        String(req.headers['x-hub-signature'] ?? ''),
        p.jira,
        config.secret(p.jira.secret),
      )
      return entry ? store.atomic(() => receiveVerified(store, p, entry)) : { ignored: true }
    })
    const checkGitlabReply = gitlabReplies(config, store, options.gitlabReadHttp)
    issueApi.post('/api/hooks/:project/gitlab', async (req) => {
      const p = getProject(config, projectId(req))
      requireThat(p.gitlab && Buffer.isBuffer(req.body), '未配置 GitLab 收件或请求格式不正确', 400)
      const secret = config.secret(p.gitlab.secret)
      if (req.headers['x-gitlab-event'] === 'Note Hook') {
        const note = gitlabNote(req.body, req.headers, p.gitlab, secret)
        return (note && !demo ? await checkGitlabReply(p, note) : undefined) ?? { ignored: true }
      }
      const entry = gitlab(req.body, req.headers, p.gitlab, secret)
      return entry ? store.atomic(() => receiveVerified(store, p, entry)) : { ignored: true }
    })
    issueApi.post('/api/hooks/:project/github', async (req) => {
      const p = getProject(config, projectId(req))
      requireThat(p.github && Buffer.isBuffer(req.body), '未配置 GitHub 收件或请求格式不正确', 400)
      const secret = config.secret(p.github.secret)
      const event = String(req.headers['x-github-event'] ?? '')
      const signature = String(req.headers['x-hub-signature-256'] ?? '')
      if (event === 'issue_comment') {
        const reply = githubComment(req.body, secret, signature, p.github)
        return (reply && store.atomic(() => receiveReply(store, p, reply))) ?? { ignored: true }
      }
      const entry = github(
        req.body,
        secret,
        signature,
        event,
        p.github.repository,
        p.github.replies?.repositoryId,
      )
      return entry ? store.atomic(() => receiveVerified(store, p, entry)) : { ignored: true }
    })
  })
  if (publicDir)
    await app.register(staticFiles, {
      root: publicDir,
      dotfiles: 'deny',
      index: 'index.html',
      cacheControl: false,
      setHeaders(reply, file) {
        const fingerprinted = /[/\\]assets[/\\][\w.-]+-[\w-]{8}\.(?:js|css|woff2|svg)$/.test(file)
        reply.header(
          'Cache-Control',
          fingerprinted ? 'public, max-age=31536000, immutable' : 'no-cache',
        )
      },
    })
  if (background) {
    const monitors = new Monitors(store, config, probes)
    // A slow webhook or an expired lease must not stop unrelated queues.
    const inflight = new Map<string, Promise<void>>()
    function start(name: string, action: () => unknown) {
      if (inflight.has(name)) return
      const started = Promise.resolve()
        .then(action)
        .then(() => {})
        .catch(() => {
          console.error('Background job failed', name)
        })
        .finally(() => {
          inflight.delete(name)
        })
      inflight.set(name, started)
    }
    const tick = () => {
      start('leases', () => runs.sweep())
      start('monitors', () => monitors.tick())
      start('plugins', () => plugins.drain())
      start('pipelines', () => pipelines.drain())
    }
    let interval: ReturnType<typeof setInterval>
    app.addHook('onReady', async () => {
      await chat.start(config, store)
      tick()
      interval = setInterval(tick, 2000)
      interval.unref()
    })
    app.addHook('onClose', async () => {
      clearInterval(interval)
      try {
        await chat.close()
      } finally {
        await Promise.allSettled(inflight.values())
        await monitors.drain()
      }
    })
  }
  return app
}
