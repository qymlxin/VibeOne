import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { lstatSync } from 'node:fs'
import { digest, loadConfig } from '../apps/server/config.ts'
import { identityPlan } from '../packages/contracts/identity-plan.ts'
import {
  folder,
  flushDir,
  hashObject,
  freshReference,
  instanceData,
  secretValue,
  writeFresh,
  replaceConfig,
  withOfflineInstance,
  jsonFile,
  textFile,
} from './instance-files.ts'
export type IdentityFiles = { from: string; subjects?: string; clientSecret?: string }
function privateFile(file: string | undefined, kind: string) {
  try {
    if (!file) throw Error()
    const stat = lstatSync(file)
    if (
      process.platform !== 'win32' &&
      ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.())
    )
      throw Error()
    return textFile(file, 131072).replace(/\r?\n$/, '')
  } catch {
    throw Error('Supply a private regular file owned by the operator (0600) for --' + kind)
  }
}
function bindings(input: string, ids: string[]) {
  const values = new Map<string, string>()
  for (const line of input.split(/\r?\n/)) {
    const n = line.indexOf('='),
      key = line.slice(0, n),
      value = line.slice(n + 1)
    if (
      n < 1 ||
      !ids.includes(key) ||
      values.has(key) ||
      !value.trim() ||
      !/^[\x20-\x7e]{1,255}$/.test(value)
    )
      throw Error('Expected one account=sub line per selected account, without duplicates')
    values.set(key, value)
  }
  if (values.size !== ids.length || new Set(values.values()).size !== ids.length)
    throw Error('Missing or duplicate account bindings')
  return values
}
function prepare(directory: string, files: IdentityFiles) {
  const parsed = identityPlan.safeParse(jsonFile(files.from))
  if (!parsed.success)
    throw Error('Invalid identity request. Export a fresh plan without private values.')
  const plan = parsed.data
  const { paths, original, settings } = instanceData(directory)
  const existing = (key: string) => secretValue(paths.secrets, key)
  const currentSecrets = new Set<string>()
  loadConfig(settings, (key) => {
    const value = existing(key)
    currentSecrets.add(value)
    return value
  })
  const target = settings.projects.find((p) => p.id === plan.project)
  if (!target) throw Error('Unknown project')
  const previous = settings.oidc
  if (!!previous === (plan.action === 'connect'))
    throw Error(
      previous ? 'An issuer already exists. Use bind or rotate.' : 'Set up enterprise login first.',
    )
  const linking = plan.action === 'connect' || plan.action === 'bind'
  const replace = plan.action === 'connect' || plan.action === 'rotate'
  if (!linking && files.subjects !== undefined)
    throw Error('This action does not accept --subjects')
  if (!replace && files.clientSecret !== undefined)
    throw Error('This action does not accept --client-secret')
  const ids = plan.action === 'rotate' ? [] : plan.accounts
  if (ids.some((id) => !target.members.some((m) => m.id === id)))
    throw Error('Select only configured members of this project')
  const subjects = linking
    ? bindings(privateFile(files.subjects, 'subjects'), ids)
    : new Map<string, string>()
  const next = structuredClone(settings)
  const generated: { id: string; key: string }[] = []
  const retired: string[] = []
  for (const u of next.users) {
    if (!ids.includes(u.id)) continue
    if (linking) {
      if (!u.key || u.subject)
        throw Error('Account already mapped. Existing bindings cannot be reassigned.')
      retired.push(u.key)
      delete u.key
      u.subject = subjects.get(u.id)!
    } else {
      if (!u.subject || u.key) throw Error('Only existing enterprise accounts can be restored')
      delete u.subject
      u.key = freshReference(paths.secrets, 'VO_RECOVERY_' + (generated.length + 1))
      generated.push({ id: u.id, key: u.key })
    }
  }
  let file: string | undefined
  let client: string | undefined
  if (replace) {
    client = privateFile(files.clientSecret, 'client-secret')
    if (
      !client ||
      client.trim() !== client ||
      /[\r\n\0]/.test(client) ||
      Buffer.byteLength(client) > 32766
    )
      throw Error('Invalid single-line client secret')
    if (currentSecrets.has(client)) throw Error('Use a fresh client secret')
    file = freshReference(paths.secrets, 'VO_OIDC_CLIENT')
    if (plan.action === 'connect') {
      const { issuer, name, clientId, method } = plan
      next.oidc = { issuer, name, clientId, method, secret: file }
    } else next.oidc = { ...previous!, secret: file }
  } else if (!next.users.some((u) => u.subject)) delete next.oidc
  if (previous && previous.secret !== next.oidc?.secret) retired.push(previous.secret)
  // Local invitations affect both access and outstanding credentials. Never silently
  // deactivate or revive invited accounts when an issuer is added or removed.
  if (!!previous !== !!next.oidc) for (const p of next.projects) p.localInvitations ??= !previous
  const read = (ref: string) => (ref === file ? client! : existing(ref))
  loadConfig(next, (key) =>
    generated.some((g) => g.key === key) ? 'pending-identity-key-for-validation/' + key : read(key),
  )
  const content = JSON.stringify(next, null, 2) + '\n'
  if (Buffer.byteLength(content) > 8 * 1024 * 1024) throw Error('Configuration exceeds 8 MiB')
  const provider = (next.oidc ?? previous)!
  const locals = new Set(next.users.filter((u) => u.key).map((u) => u.id))
  const summary = {
    action: plan.action,
    project: plan.project,
    issuer: provider.issuer,
    clientId: provider.clientId,
    method: provider.method,
    name: provider.name,
    ...(plan.action === 'connect' ? { callback: plan.origin + '/api/oidc/callback' } : {}),
    enterpriseEnabled: !!next.oidc,
    projects: next.projects.map((p) => ({
      project: p.id,
      invitations: p.localInvitations ?? !next.oidc,
      localAdminRemains: p.members.some((m) => m.roles.includes('admin') && locals.has(m.id)),
      affected: p.members
        .filter((m) => ids.includes(m.id) || (plan.action === 'rotate' && !locals.has(m.id)))
        .map((m) => ({ id: m.id, roles: m.roles })),
    })),
    generated,
    retired,
    clientFile: file,
  }
  const before = digest(original),
    after = digest(content)
  const approval = hashObject({
    operation: 'company-identity',
    before,
    after,
    summary,
    client: client ? digest(client) : undefined,
  })
  return {
    review: { ...summary, approval },
    paths,
    original,
    read,
    next,
    content,
    client,
    before,
    after,
  }
}
export function identityReview(dir: string, files: IdentityFiles) {
  return prepare(dir, files).review
}
export function applyIdentity(dir: string, files: IdentityFiles, confirm: string) {
  return withOfflineInstance(dir, () => {
    const { review, paths, original, read, next, content, client, before, after } = prepare(
      dir,
      files,
    )
    if (!confirm || confirm !== review.approval)
      throw Error('Approval mismatch. Review current identities and the private files again.')
    const values = new Map(
      review.generated.map(({ key }) => [key, randomBytes(32).toString('base64url')]),
    )
    if (review.clientFile) values.set(review.clientFile, client!)
    loadConfig(next, (key) => values.get(key) ?? read(key))
    const receipt = {
      format: 'io.vibeone.identity.v1',
      at: new Date().toISOString(),
      before,
      after,
      review,
    }
    const history = hashObject(receipt)
    const home = folder(join(paths.dir, 'identity-history'), true)
    writeFresh(join(home, history + '.json'), JSON.stringify(receipt, null, 2) + '\n')
    flushDir(home)
    for (const [key, value] of values) writeFresh(join(paths.secrets, key), value + '\n')
    flushDir(paths.secrets)
    replaceConfig(paths.config, original, content)
    return {
      action: review.action,
      revision: after,
      history,
      generated: review.generated,
      retired: review.retired,
      restartRequired: true,
    }
  })
}
