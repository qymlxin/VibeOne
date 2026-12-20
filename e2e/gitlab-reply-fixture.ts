import { labEvents, labLink, labKey, labProof } from '../tests/gitlab-replies-fixture.ts'

export function setupGitlabReplies(config: { users: unknown[]; projects: unknown[] }) {
  const members = [
    { id: 'glreply_admin', name: '工单管理员', roles: ['admin'] },
    { id: 'glreply_product', name: '工单产品负责人', roles: ['product'] },
    { id: 'glreply_viewer', name: '工单观察者', roles: ['viewer'] },
  ]
  config.users.push(...members.map(({ id }) => ({ id, key: 'USER_' + id.toUpperCase() })))
  config.projects.push({ id: 'GLREPLY', name: 'GitLab 回复验收', members, gitlab: labLink })
}

// The synthetic note ID encodes its creation time. No shared payloads or GitLab connections.
export const gitlabReadHttp: typeof fetch = async (url, options) => {
  const { variables } = JSON.parse(String(options?.body))
  const match = /^gid:\/\/gitlab\/Note\/([1-9]\d{12})$/.exec(String(variables.note))
  if (
    String(url) !== 'https://code.example:8443/api/graphql' ||
    options?.method !== 'POST' ||
    options.redirect !== 'error' ||
    new Headers(options.headers).get('authorization') !==
      'Bearer ' + labKey(labLink.replies.token) ||
    variables.issue !== 'gid://gitlab/Issue/917' ||
    !match
  )
    throw Error('Unexpected GitLab verification request')
  const { note } = labEvents(Number(match[1]))
  note.object_attributes.id = Number(match[1])
  return Response.json({ data: labProof(note) })
}
