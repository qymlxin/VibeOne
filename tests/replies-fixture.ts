import { createHmac, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { loadConfig, type Project } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { pluginGroups } from '../packages/contracts/catalog.ts'
import { fixture, settings, testKey } from './fixtures.ts'

export const githubLink = {
  secret: 'GITHUB_KEY',
  repository: 'org/repo',
  replies: { repositoryId: 455, authors: [100, 101], serviceId: 99 },
}
const repo = { id: 455, full_name: 'Org/Repo' }
const actor = { login: 'support-person', id: 100, type: 'User' }
export const issueOpened = {
  action: 'opened',
  repository: repo,
  issue: {
    id: 4332,
    number: 28,
    title: 'Business request',
    body: 'Public question',
    user: { login: 'lead' },
  },
}
export const commentCreated = {
  action: 'created',
  repository: repo,
  issue: issueOpened.issue,
  sender: actor,
  comment: {
    id: 135,
    issue_url: 'https://api.github.com/repos/Org/Repo/issues/28',
    user: actor,
    performed_via_github_app: null,
    created_at: '2026-12-09T14:12:01Z',
    body: 'Private reply, use the actual refund date.',
  },
}
export async function replyFixture(
  t: TestContext,
  options: { patch?: Partial<Project>; feedbackHttp?: typeof fetch } = {},
) {
  const source = settings()
  const { store } = fixture(t)
  const base = source.projects[0]!
  const config = loadConfig(
    {
      users: source.users,
      projects: [
        {
          ...base,
          github: githubLink,
          subscriptions: [
            {
              id: 'all',
              name: 'All',
              events: pluginGroups,
              url: 'https://events.invalid/receive',
              signingKey: 'PLUGIN_SIGN',
            },
          ],
          ...options.patch,
        },
        {
          id: 'TWO',
          name: 'Other',
          members: base.members,
          github: { ...githubLink, secret: 'GITHUB_TWO' },
        },
      ],
    },
    testKey,
  )
  const project = config.projects[0]!
  let outbound = 0
  const deny = async () => {
    outbound++
    throw Error('Unexpected outbound call')
  }
  const app = await createServer({
    store,
    config,
    origin: 'https://work.example',
    feedbackHttp: options.feedbackHttp ?? deny,
    mergeHttp: deny,
    draftHttp: deny,
  })
  t.after(() => app.close())
  function hook(
    body: object,
    event = 'issue_comment',
    project = 'ONE',
    secret = project === 'ONE' ? 'GITHUB_KEY' : 'GITHUB_TWO',
  ) {
    const payload = JSON.stringify(body, null, 2)
    const signature =
      'sha256=' + createHmac('sha256', testKey(secret)).update(payload).digest('hex')
    return app.inject({
      method: 'POST',
      url: '/api/hooks/' + project + '/github',
      payload,
      headers: {
        host: 'work.example',
        'content-type': 'application/json',
        'x-github-delivery': randomUUID(),
        'x-github-event': event,
        'x-hub-signature-256': signature,
      },
    })
  }
  const original = (p = 'ONE') => hook(issueOpened, 'issues', p)
  const reply = (id = commentCreated.comment.id, p = 'ONE') =>
    hook({ ...commentCreated, comment: { ...commentCreated.comment, id } }, 'issue_comment', p)
  const ctx = { store, project, member: project.members.find((m) => m.id === 'product')! }
  return { store, app, hook, project, config, ctx, original, reply, outbound: () => outbound }
}
