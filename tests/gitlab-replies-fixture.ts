import { randomUUID } from 'node:crypto'
import { Webhook } from 'standardwebhooks'
import { digest, type Project } from '../apps/server/config.ts'
import { testKey } from './fixtures.ts'

export const labKey = (name: string) =>
  name.startsWith('LAB_SIGN')
    ? 'whsec_' + Buffer.from(digest(testKey(name)), 'hex').toString('base64')
    : testKey(name)
export const labLink = {
  secret: 'LAB_SIGN',
  projectId: 42,
  projectUrl: 'https://code.example:8443/demo/shop/orders',
  replies: {
    readerId: 61,
    authors: [71, 72],
    serviceId: 81,
    audienceApproved: true,
    token: 'LAB_VERIFY',
  },
  feedback: { token: 'LAB_POST' },
} satisfies NonNullable<Project['gitlab']>

export function labEvents(now = Date.now()) {
  const created_at = new Date(now).toISOString()
  const project = {
    id: labLink.projectId,
    web_url: labLink.projectUrl,
    path_with_namespace: 'demo/shop/orders',
  }
  const issue = { id: 917, iid: 28, type: 'Issue', project_id: project.id, confidential: false }
  const original = {
    object_kind: 'issue',
    event_type: 'issue',
    project,
    user: { id: 74, username: 'ops' },
    object_attributes: {
      ...issue,
      action: 'open',
      created_at,
      title: 'Review exports',
      description: 'Reports need a clear date.',
    },
  }
  const note = {
    object_kind: 'note',
    event_type: 'note',
    project,
    project_id: project.id,
    issue,
    user: { id: 71, username: 'refund-owner', email: 'redacted@example.invalid' },
    object_attributes: {
      id: 813,
      action: 'create',
      author_id: 71,
      noteable_id: issue.id,
      noteable_type: 'Issue',
      project_id: project.id,
      internal: false,
      system: false,
      type: null,
      attachment: null,
      line_code: null,
      commit_id: '',
      updated_by_id: null,
      created_at,
      updated_at: created_at,
      url: project.web_url + '/-/issues/' + issue.iid + '#note_813',
      note: 'Count a refund in the month it was completed.',
      description: 'Never use rendered content.',
    },
  }
  return { original, note }
}

export function signedLab(
  body: unknown,
  event = 'Note Hook',
  token = labKey(labLink.secret),
  date = new Date(),
) {
  const id = randomUUID()
  const payload = JSON.stringify(body, null, 2)
  const headers = {
    'x-gitlab-event': event,
    'webhook-id': id,
    'webhook-timestamp': String(Math.floor(date.getTime() / 1000)),
    'webhook-signature': new Webhook(token).sign(id, date, payload),
  }
  return { payload, headers }
}

export function labProof(note: ReturnType<typeof labEvents>['note']) {
  const attrs = note.object_attributes
  const stamp = attrs.created_at.replace(/\.\d+Z$/, 'Z')
  return {
    currentUser: { id: 'gid://gitlab/User/' + labLink.replies.readerId, active: true },
    issue: {
      id: 'gid://gitlab/Issue/' + note.issue.id,
      iid: String(note.issue.iid),
      projectId: note.project.id,
      confidential: false,
    },
    note: {
      id: 'gid://gitlab/Note/' + attrs.id,
      noteableType: 'Issue',
      noteableId: note.issue.id,
      internal: false,
      system: false,
      imported: false,
      createdAt: stamp,
      updatedAt: stamp,
      lastEditedAt: stamp,
      lastEditedBy: null,
      author: { id: 'gid://gitlab/User/' + note.user.id, active: true, bot: false, human: true },
      project: {
        id: 'gid://gitlab/Project/' + note.project.id,
        fullPath: note.project.path_with_namespace,
      },
    },
  }
}
