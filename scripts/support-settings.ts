import { join } from 'node:path'
import { configuration, loadConfig, type Project } from '../apps/server/config.ts'
import { inspect, readBounded, unchanged } from './support-files.ts'
import { referenceLimit, settingsReport, type SettingsReport } from './support-report.ts'

const settingsLimit = 8 * 1024 * 1024

function credentials(directory: string, names: Set<string>) {
  if (names.size > referenceLimit) return { state: 'limited' as const }
  const result = {
    state: 'checked' as const,
    total: names.size,
    missing: 0,
    unsafe: 0,
    shared: 0,
    unreadable: 0,
  }
  const root = join(directory, 'secrets')
  const folder = inspect(root, 'directory')
  for (const name of names) {
    const entry = folder.info ? inspect(join(root, name)) : folder
    if (!entry.info) result[entry.state]++
    else if (!entry.info.size || entry.info.size > 32768n) result.unsafe++
    else if (entry.state === 'shared') result.shared++
  }
  return result
}

function coverage(projects: Project[]) {
  const count = (test: (p: Project) => unknown) => projects.filter(test).length
  return {
    intakeApi: count((p) => p.intakeKey),
    chat: count((p) => p.feishu || p.dingtalk || p.wecom),
    issues: count((p) => p.github || p.gitlab || p.jira),
    drafting: count((p) => p.bot),
    runner: count((p) => p.runnerKey),
    builds: count((p) => p.quality),
    deployment: count((p) => p.environments.length),
    production: count((p) => p.environments.some((target) => target.production)),
    monitors: count((p) => p.monitors?.length),
    alerts: count((p) => p.alertKey),
    subscriptions: count((p) => p.subscriptions.length),
    metrics: count((p) => p.metricsKey),
    audit: count((p) => p.auditKey),
  }
}

function targets(projects: Project[]) {
  const result = {
    total: 0,
    production: 0,
    productionWithoutBuilds: 0,
    productionWithoutReceipt: 0,
    invalidChecks: 0,
  }
  for (const project of projects) {
    const resources = new Map(
      project.resources.map((resource) => [resource.id, resource.environment]),
    )
    for (const target of project.environments) {
      result.total++
      if (target.checks.some((id) => resources.get(id) !== target.id)) result.invalidChecks++
      if (!target.production) continue
      result.production++
      if (!project.quality) result.productionWithoutBuilds++
      if (target.delivery !== 'webhook') result.productionWithoutReceipt++
    }
  }
  return result
}

function summarize(directory: string, raw: unknown): SettingsReport {
  const parsed = configuration.safeParse(raw)
  if (!parsed.success) return { state: 'invalid' }
  const projects = parsed.data.projects
  const summary = {
    projects: projects.length,
    coverage: coverage(projects),
    targets: targets(projects),
  }
  const names = new Set<string>()
  try {
    // Reuse all static relationship checks without asking for any credential values.
    // Distinct references get distinct placeholders accepted by the signing-token syntax.
    loadConfig(raw, (name) => {
      if (names.size <= referenceLimit) names.add(name)
      return 'whsec_' + Buffer.from(name.padEnd(32, '\0')).toString('base64')
    })
  } catch {
    return { state: 'inconsistent', ...summary, references: { state: 'incomplete' } }
  }
  return { state: 'ready', ...summary, references: credentials(directory, names) }
}

export function readSettings(directory: string): SettingsReport {
  const path = join(directory, 'project.json')
  const file = inspect(path)
  if (!file.info) return { state: file.state }
  if (file.info.size > settingsLimit) return { state: 'limited' }
  let bytes: Buffer
  try {
    bytes = readBounded(path, file.info, settingsLimit)
  } catch {
    return { state: unchanged(file.info, inspect(path).info) ? 'unreadable' : 'changed' }
  }
  let result: SettingsReport
  try {
    const text = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(bytes)
    result = summarize(directory, JSON.parse(text))
  } catch {
    result = { state: 'invalid' }
  }
  if (!unchanged(file.info, inspect(path).info)) return { state: 'changed' }
  return settingsReport.parse(result)
}
