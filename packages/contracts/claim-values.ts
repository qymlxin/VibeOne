import { validDigest, validRepository } from './images.ts'
import type { InstallDraft, Output } from './install-values.ts'
export type ClaimAction = 'backup' | 'verify' | 'drill' | 'restore'
export type ClaimInput = {
  action: ClaimAction
  namespace: string
  snapshot: string
  image: string
  pullSecret: string
  source: string
  archive: string
  target: string
  keySecret: string
  sha256: string
}
export type ClaimField = Exclude<keyof ClaimInput, 'action'>
export type ClaimError = { field: ClaimField; error: string }
export function blankClaim({ namespace, claim, image, pullSecret }: InstallDraft): ClaimInput {
  return {
    action: 'backup',
    namespace,
    image,
    pullSecret,
    source: claim,
    archive: '',
    target: '',
    keySecret: '',
    sha256: '',
    snapshot: '',
  }
}
const label = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/
function error(field: ClaimField, error: string): ClaimError {
  return { field, error }
}
export function prepareClaim(d: ClaimInput, reserved: readonly string[] = []): Output | ClaimError {
  const {
    action,
    snapshot,
    namespace,
    image,
    pullSecret,
    archive,
    keySecret,
    source,
    target,
    sha256,
  } = d
  if (!['backup', 'verify', 'drill', 'restore'].includes(action))
    return error('snapshot', '请选择维护操作。')
  const backup = action === 'backup',
    restore = action === 'restore'
  if (!label.test(namespace))
    return error('namespace', '请输入有效的命名空间，仅用小写字母、数字和中间连字符。')
  if (!label.test(snapshot) || snapshot.length > 32)
    return error('snapshot', '快照编号最多 32 位，仅用小写字母、数字和中间连字符。')
  const [repo, digest, ...extra] = image.split('@')
  if (
    !repo ||
    !digest ||
    extra.length ||
    !validRepository(repo) ||
    !validDigest(digest) ||
    repo.startsWith('registry.example/')
  )
    return error('image', '请使用已核验的仓库地址和 sha256 镜像摘要。')
  if (!label.test(archive)) return error('archive', '请输入独立归档卷的 PVC 名称。')
  if (backup || restore) {
    if (!label.test(source) || source === archive)
      return error('source', '请填写原数据卷名称，不能与归档卷相同。')
  }
  if (restore && (!label.test(target) || target === source || target === archive))
    return error('target', '请使用独立的新空卷，不能与原数据卷或归档卷相同。')
  if (pullSecret && (!label.test(pullSecret) || reserved.includes(pullSecret)))
    return error('pullSecret', '请核对镜像拉取 Secret 名称。')
  if (!label.test(keySecret) || keySecret === pullSecret || reserved.includes(keySecret))
    return error('keySecret', '请指定独立 Secret，不能与业务凭据、TLS 或镜像拉取共用。')
  if (!backup && !/^[a-f0-9]{64}$/.test(sha256))
    return error('sha256', '请输入备份时留存的 64 位小写十六进制数据库摘要。')
  const name = action + '-' + snapshot
  const file = snapshot + '.' + action + '.values.json'
  const values = {
    action,
    namespace,
    snapshot,
    image,
    pullSecret,
    archive,
    keySecret,
    ...(backup || restore ? { source } : {}),
    ...(restore ? { target } : {}),
    ...(!backup ? { sha256 } : {}),
  }
  return {
    file,
    content: JSON.stringify(values, null, 2) + '\n',
    check:
      'helm template ' +
      name +
      ' ./deploy/helm/vibeone-recovery --namespace ' +
      namespace +
      ' --values ' +
      file,
  }
}
