// Match specific capabilities as well as IDs. Never discover or bundle provider adapters.
export const policies = {
  files: ['workspace.read', 'artifact.write'],
  editor: ['workspace.read', 'workspace.edit'],
  changes: ['workspace.read'],
  terminal: ['workspace.read', 'desktop.terminal'],
  fileops: ['workspace.read', 'workspace.manage', 'desktop.editor'],
  compare: ['workspace.read', 'artifact.write', 'workspace.edit'],
  image: ['workspace.read'],
  reader: ['workspace.read'],
  skills: ['workspace.skills'],
  tasks: ['workspace.read', 'git.read', 'artifact.write', 'workspace.edit'],
  browser: ['desktop.browser'],
  alerts: ['desktop.alerts'],
}
export const localApps = new Set([
  'editor',
  'compare',
  'fileops',
  'image',
  'reader',
  'skills',
  'tasks',
  'alerts',
])
export function checked(name, m) {
  if (
    !Object.hasOwn(policies, name) ||
    m.id !== 'dev.vibeone.' + name ||
    m.version !== '0.1.0' ||
    m.panels?.length !== 1 ||
    m.panels[0].id !== name ||
    JSON.stringify(m.permissions) !== JSON.stringify(policies[name])
  )
    throw Error('Incompatible desktop App')
  return { name, manifest: m }
}
export function selected(value) {
  const names = value === undefined ? Object.keys(policies) : value.split(',')
  if (
    !names.length ||
    new Set(names).size !== names.length ||
    names.some((n) => !Object.hasOwn(policies, n))
  )
    throw Error('Choose a comma-separated subset of ' + Object.keys(policies).join(','))
  return names
}
