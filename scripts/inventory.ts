import { execFileSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { join } from 'node:path'

export const scopes = ['server', 'web', 'runner', 'deployer', 'plugin-sdk', 'prototype'] as const
type Scope = (typeof scopes)[number]
type Property = { name: string; value: string }
type Component = {
  'bom-ref': string
  version: string
  properties?: Property[]
}
type Edge = { ref: string; dependsOn: string[] }
type Inventory = {
  bomFormat: string
  metadata: { component: Component }
  components: Component[]
  dependencies: Edge[]
}

const pathProperty = 'cdx:npm:package:path'
function withoutPaths(component: Component) {
  return { ...component, properties: component.properties?.filter((p) => p.name !== pathProperty) }
}

// npm 10 assigns the same reference to identical packages at multiple installation paths.
// Collapse only truly identical nodes. Never guess which edge or integrity hash should win.
export function normalizeInventory(value: Inventory, scope: Scope, version: string): Inventory {
  const root = value.metadata.component
  const study = scope === 'prototype'
  const top = (study ? 'vibeone-delivery-study' : 'vibeone') + '@' + version
  const selected = study ? top : '@vibeone/' + scope + '@' + version
  if (value.bomFormat !== 'CycloneDX' || root['bom-ref'] !== top || root.version !== version)
    throw Error('Unexpected inventory root or version for ' + scope)
  const components = new Map<string, Component>()
  for (const item of value.components) {
    const ref = item['bom-ref']
    if (!ref || ref === top) throw Error('Invalid inventory reference')
    const existing = components.get(ref)
    if (!existing) {
      components.set(ref, structuredClone(item))
      continue
    }
    if (!isDeepStrictEqual(withoutPaths(existing), withoutPaths(item)))
      throw Error('Conflicting package metadata for ' + ref)
    for (const p of item.properties ?? []) {
      if (p.name !== pathProperty || existing.properties?.some((q) => isDeepStrictEqual(p, q)))
        continue
      ;(existing.properties ??= []).push(p)
    }
  }
  if (!study && components.get(selected)?.version !== version)
    throw Error('Missing workspace version for ' + scope)
  const edges = new Map<string, Edge>()
  for (const edge of value.dependencies) {
    const existing = edges.get(edge.ref)
    if (existing && !isDeepStrictEqual(existing, edge))
      throw Error('Conflicting dependency graph for ' + edge.ref)
    if (edge.ref !== top && !components.has(edge.ref)) throw Error('Unexpected dependency owner')
    if (edge.dependsOn.some((key) => !components.has(key)))
      throw Error('Missing dependency component')
    edges.set(edge.ref, edge)
  }
  // npm omits the virtual workspace link on the filtered root.
  const entry = edges.get(top)
  if (!entry) throw Error('Missing inventory root')
  if (!study && entry.dependsOn.length === 0) edges.set(top, { ...entry, dependsOn: [selected] })
  const visited = new Set([top])
  for (const ref of visited) {
    const edge = edges.get(ref)
    if (!edge) throw Error('Missing dependency list for ' + ref)
    for (const dependency of edge.dependsOn) visited.add(dependency)
  }
  if (visited.size !== components.size + 1) throw Error('Unreachable dependency in ' + scope)
  const refs = [...components.keys()]
  const has = (name: string) => refs.some((ref) => ref.startsWith(name + '@'))
  if (scope === 'runner') {
    if (!has('@openai/codex-sdk') || !has('@anthropic-ai/claude-agent-sdk'))
      throw Error('Missing official SDK in runner')
  } else if (
    refs.some((ref) => /^@(?:openai\/codex|anthropic-ai\/claude-agent-sdk)(?:-|@)/.test(ref))
  ) {
    throw Error('Coding runtime outside runner in ' + scope)
  }
  return { ...value, components: [...components.values()], dependencies: [...edges.values()] }
}

export function workspaceInventory(source: string, scope: Scope, version: string) {
  const study = scope === 'prototype'
  const output = execFileSync(
    'npm',
    [
      'sbom',
      '--sbom-format=cyclonedx',
      '--package-lock-only',
      '--omit=dev',
      study ? '--workspaces=false' : '--workspace=@vibeone/' + scope,
    ],
    {
      cwd: study ? join(source, 'prototype/delivery') : source,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    },
  )
  return normalizeInventory(JSON.parse(output) as Inventory, scope, version)
}
