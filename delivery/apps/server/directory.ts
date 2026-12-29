import { randomBytes, randomUUID } from 'node:crypto'
import {
  memberAction,
  redeemInvitation,
  type DirectoryList,
  type DirectoryMember,
  type Issued,
} from '../../packages/contracts/members.ts'
import type { Member } from '../../packages/contracts/model.ts'
import { authorize, digest, type Config, type Project } from './config.ts'
import type { Store } from './store.ts'
import type { Context } from './context.ts'
import { conflict, requireThat } from './errors.ts'

const random = () => randomBytes(32).toString('base64url')
const maxAccounts = 500
const selection =
  'SELECT id,name,roles,version,deadline,credential IS NOT NULL AS active FROM project_members WHERE project=?'
type Row = Record<string, unknown>

export class Directory {
  private readonly store: Store
  private readonly config: Config
  private readonly demo: boolean
  private readonly fixed = new Map<string, DirectoryMember[]>()
  constructor(config: Config, store: Store, demo = false) {
    this.config = config
    this.store = store
    this.demo = demo
    const users = new Map(config.users.map((u) => [u.id, u]))
    const ids = store.db.prepare('SELECT id FROM project_members').all()
    if (ids.some((row) => users.has(String(row.id))))
      throw Error('A configured identity conflicts with a local project identity')
    for (const project of config.projects) {
      this.fixed.set(
        project.id,
        project.members
          .filter((m) => users.has(m.id))
          .map((m) => ({
            ...m,
            source: users.get(m.id)!.subject ? 'enterprise' : 'config',
            state: 'active',
            version: 0,
          })),
      )
      this.reload(project)
    }
  }
  enabled(project: Project) {
    return !this.demo && (project.localInvitations ?? !this.config.oidc)
  }
  get supportsInvites() {
    return this.config.projects.some((p) => this.enabled(p))
  }
  private row(data: Row): DirectoryMember {
    const expires = data.deadline ? String(data.deadline) : undefined
    return {
      id: String(data.id),
      name: String(data.name),
      roles: JSON.parse(String(data.roles)),
      version: Number(data.version),
      source: 'local',
      expires,
      state: data.active
        ? 'active'
        : expires
          ? expires > this.store.now()
            ? 'pending'
            : 'expired'
          : 'disabled',
    }
  }
  private reload(project: Project) {
    const simple = ({ id, name, roles }: Member) => ({ id, name, roles })
    const base = this.fixed.get(project.id)!.map(simple)
    if (this.enabled(project))
      for (const row of this.store.db
        .prepare(selection + ' AND credential IS NOT NULL ORDER BY rowid')
        .all(project.id)) {
        base.push(simple(this.row(row)))
      }
    project.members = base
  }
  owner(hash: string) {
    const row = this.store.db
      .prepare('SELECT project,id FROM project_members WHERE credential=?')
      .get(hash)
    if (!row) return
    const project = this.config.projects.find((p) => p.id === row.project)
    if (project && this.enabled(project)) return String(row.id)
  }
  list({ project, member }: Context): DirectoryList {
    authorize(member, 'admin')
    const items = this.store.db
      .prepare(selection + ' ORDER BY rowid DESC')
      .all(project.id)
      .map((row) => this.row(row))
    return { enabled: this.enabled(project), items: [...this.fixed.get(project.id)!, ...items] }
  }
  change({ project, member }: Context, input: unknown): Issued {
    authorize(member, 'admin')
    requireThat(this.enabled(project), '本项目未启用本地邀请', 403)
    const c = memberAction.parse(input)
    const { store } = this
    const p = project.id
    const out = store.atomic(() => {
      const id = c.action === 'invite' ? 'tm-' + randomUUID() : c.id
      const code =
        c.action === 'invite' || c.action === 'reset' ? 'vo_invite_' + random() : undefined
      const expires = code ? new Date(Date.parse(store.now()) + 86400000).toISOString() : undefined
      const hash = code ? digest(code) : null
      if (c.action === 'invite') {
        if (
          store.db
            .prepare('SELECT 1 FROM project_members WHERE project=? AND request=?')
            .get(p, c.request)
        )
          conflict('此邀请已创建，若未收到邀请码请重发')
        const count = store.db
          .prepare('SELECT COUNT(*) AS n FROM project_members WHERE project=?')
          .get(p)!
        requireThat(Number(count.n) < maxAccounts, '本项目的本地成员已达上限')
        requireThat(!this.config.users.some((u) => u.id === id), '身份编号冲突，请重试')
        store.db
          .prepare(
            'INSERT INTO project_members(id,project,request,name,roles,version,invite,deadline) VALUES(?,?,?,?,?,1,?,?)',
          )
          .run(id, p, c.request, c.name, JSON.stringify(c.roles), hash, expires!)
      } else {
        const row = store.db.prepare(selection + ' AND id=? AND version=?').get(p, id, c.version)
        if (!row) conflict('成员已更新，请刷新列表后重试')
        if (c.action === 'roles') {
          requireThat(row.active, '仅可调整可用成员的权限')
          store.db
            .prepare(
              'UPDATE project_members SET roles=?,version=version+1 WHERE project=? AND id=?',
            )
            .run(JSON.stringify(c.roles), p, id)
        } else {
          requireThat(c.action !== 'disable' || row.deadline || row.active, '账号已停用')
          store.db
            .prepare(
              'UPDATE project_members SET roles=?,credential=NULL,invite=?,deadline=?,version=version+1 WHERE project=? AND id=?',
            )
            .run(
              c.action === 'reset' ? JSON.stringify(c.roles) : String(row.roles),
              hash,
              expires ?? null,
              p,
              id,
            )
        }
      }
      const action = {
        invite: '创建邀请',
        reset: '重发邀请',
        disable: '停用成员',
        roles: '调整权限',
      }[c.action]
      store.event(p, member, {
        type: 'member.' + c.action,
        subject: id,
        note: action + ('roles' in c ? ' · ' + c.roles.join(', ') : ''),
      })
      return { id, code, expires }
    })
    this.reload(project)
    return out
  }
  redeem(input: unknown) {
    const { code } = redeemInvitation.parse(input)
    const { store } = this
    const message = '邀请码无效、已使用或已过期'
    const { token, project } = store.atomic(() => {
      const hash = digest(code)
      const row = store.db
        .prepare('SELECT project,id,name FROM project_members WHERE invite=? AND deadline>?')
        .get(hash, store.now())
      const project = this.config.projects.find((p) => p.id === row?.project)
      requireThat(row && project && this.enabled(project), message, 400, 'invite_invalid')
      const token = 'vo_member_' + random()
      const changed = store.db
        .prepare(
          'UPDATE project_members SET credential=?,invite=NULL,deadline=NULL,version=version+1 WHERE invite=?',
        )
        .run(digest(token), hash)
      requireThat(changed.changes, message)
      const actor = { id: String(row.id), name: String(row.name) }
      store.event(project.id, actor, {
        type: 'member.joined',
        subject: actor.id,
        note: '成员领取个人密钥',
      })
      return { token, project }
    })
    this.reload(project)
    return { token }
  }
}
