export const maxPaths = 8
export function unwrapTemplate(data: any, project: string) {
  if (data?.format !== 'io.vibeone.traffic.v1' || data.project !== project || !data.paths?.length)
    throw Error('请选择当前项目的有效分流模板。')
  return data
}
export function routeDraft(editor: any) {
  const aliases = Array.from(new Set(editor.paths.flatMap((path: any) => path.pools)))
  return {
    aliases,
    paths: editor.paths.map((path: any) => ({
      prefix: path.prefix,
      weights: aliases.map((pool) =>
        path.pools.includes(pool)
          ? String(path.traffic.find((t: any) => t.pool === pool)?.weight ?? 0)
          : null,
      ),
    })),
  }
}
export function collectPaths(paths: any[], aliases: string[]) {
  if (new Set(paths.map((r) => r.prefix)).size !== paths.length)
    throw Error('每条路径的前缀须唯一。')
  return paths.map(({ prefix, weights }, idx) => {
    if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(prefix))
      throw Error('路径 ' + (idx + 1) + ' 请以斜线开头和结尾。')
    const pools = aliases.filter((_, i) => weights[i] !== null)
    const traffic = aliases
      .map((pool, i) => ({ pool, weight: +weights[i] }))
      .filter((p) => p.weight)
    if (traffic.reduce((a, r) => a + r.weight, 0) !== 100)
      throw Error('请将 ' + prefix + ' 的流量权重调整为 100%。')
    return { prefix, pools, traffic }
  })
}
export function proposedRoutes(editor: any, paths: any[]) {
  const next = collectPaths(paths, routeDraft(editor).aliases)
  const rows = next.map(({ prefix, traffic }) => ({ prefix, traffic }))
  const file = rows.length === 1 ? { traffic: rows[0].traffic } : { routes: rows }
  return { file, rows }
}
