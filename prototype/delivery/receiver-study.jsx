import { collectPaths, scopeFor, toRouteFile } from '../../packages/contracts/gateway-rules.ts'
import { useState } from 'react'
import { ReceiverLauncher } from '../../apps/web/src/receiver-view.tsx'
export function ReceiverStudy({ Modal }) {
  const [count, set] = useState(0)
  return (
    <main style={{ margin: '42px auto', maxWidth: 725, padding: '0 16px' }}>
      <h1>发布与网关</h1>
      <ReceiverLauncher
        project="SHOP"
        workspace="https://delivery.example"
        Modal={Modal}
        assess={(value) =>
          value.digest?.startsWith('sha256:b')
            ? { blocked: true, message: '参照版本与近期检查不符，请从当前版本重新导出模板。' }
            : { blocked: false, message: '目标尚未登记，本次仅核对模板。' }
        }
        inspect={({ values }) => {
          if (!values.endpoint.startsWith('https://')) throw Error('请检查接收器地址。')
        }}
        prepare={async ({ driver, pools, values, paths }) => {
          await new Promise((r) => setTimeout(r, 150))
          const identity = values.uid ?? 'sha256:' + '2d'.repeat(32)
          const gateway = ['nginx', 'traefik', 'caddy', 'haproxy'].includes(driver)
          const rows = gateway
            ? collectPaths(
                paths ?? [
                  {
                    prefix: values.prefix,
                    stripPrefix: values.stripPrefix === 'yes',
                    weights: pools.map((p) => p.weight),
                  },
                ],
                pools.map((p) => p.pool),
              )
            : undefined
          const profile = rows?.map(({ prefix, stripPrefix, pools }) => ({
            prefix,
            ...(stripPrefix ? { stripPrefix } : {}),
            pools,
          }))
          return {
            config: {
              project: 'SHOP',
              environment: values.environment,
              driver,
              ...(profile
                ? { profile: paths ? { prefix: scopeFor(profile), paths: profile } : profile[0] }
                : {}),
            },
            identity,
            route: rows && toRouteFile(rows),
            template: rows && {
              format: 'io.vibeone.traffic.v1',
              target: {
                kind: driver,
                name: values.name,
                scope: values.host + ' ' + scopeFor(rows),
                profile: identity,
                package: values.package,
              },
              project: 'SHOP',
              environment: values.environment,
              paths: rows,
            },
            entries: [
              'environment/preview',
              'resource/preview-deploy',
              'resource/preview-ready',
              'quality',
            ].map((key) => ({ key })),
          }
        }}
        insert={(entries) => {
          if (count) throw Error('方案中已有同一项，请到待变更清单编辑。')
          set(entries.length)
        }}
      />
      <p role="status">待变更 {count} 项</p>
      <button className="outline" onClick={() => (document.documentElement.dataset.theme = 'dark')}>
        切换主题
      </button>
    </main>
  )
}
