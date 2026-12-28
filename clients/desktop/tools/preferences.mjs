// Local-only preferences. Only the fixed App fields below may enter an App's
// configuration. No startup command, URL, environment or transport setting.
const range = (min, max) => (value) => Number.isInteger(value) && value >= min && value <= max
const flag = (value) => typeof value === 'boolean'
const fields = {
  theme: ['follow', (value) => ['follow', 'dark', 'light'].includes(value)],
  accent: ['blue', (value) => ['blue', 'teal', 'violet'].includes(value)],
  width: [540, range(390, 2600)],
  fontSize: [12, range(10, 24), 'terminal'],
  scrollback: [5000, range(500, 50000), 'terminal'],
  cursorBlink: [true, flag, 'terminal'],
  filesTree: [true, flag, 'files'],
  changesTree: [true, flag, 'changes'],
}

export function editable(name, installed) {
  const app = fields[name]?.[2]
  return name !== 'width' && (!app || installed(app))
}
export function preferences(data = {}, installed) {
  const invalid = '本机偏好设置无效，请检查类型和范围'
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(invalid)
  for (const [name, value] of Object.entries(data)) {
    if (!Object.hasOwn(fields, name)) throw Error(invalid)
    const [, check, plugin] = fields[name]
    if (!check(value) || (installed && plugin && !installed.has(plugin))) throw Error(invalid)
  }
  if (installed) return data
  return Object.fromEntries(
    Object.entries(fields).map(([name, [initial]]) => [name, data[name] ?? initial]),
  )
}
export function configuration(name, values) {
  if (name === 'terminal') {
    const { fontSize, scrollback, cursorBlink } = values
    return { fontSize, scrollback, cursorBlink }
  }
  if (name === 'files') return { showTreeByDefault: values.filesTree }
  if (name === 'changes') return { showTreeByDefault: values.changesTree }
  return {}
}
