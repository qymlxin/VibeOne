import { collectPaths } from '../../packages/contracts/gateway-rules.ts'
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
          if (paths?.length) {
            const rows = collectPaths(
              paths,
              pools.map((p) => p.pool),
            )
            const target = {
              kind: driver,
              name: values.name,
              scope: values.host + ' /',
              profile: identity,
              package: values.package,
            }
            return {
              config: {
                environment: values.environment,
                profile: { paths: rows.map(({ prefix, pools }) => ({ prefix, pools })) },
              },
              identity,
              route: { routes: rows.map(({ prefix, traffic }) => ({ prefix, traffic })) },
              template: {
                format: 'io.vibeone.traffic.v1',
                target,
                project: 'SHOP',
                environment: values.environment,
                paths: rows,
              },
              entries: [{ key: 'environment/preview' }],
            }
          }
          const route = ['nginx', 'traefik', 'caddy', 'haproxy'].includes(driver)
            ? {
                traffic: pools
                  .filter((p) => +p.weight)
                  .map(({ pool, weight }) => ({ pool, weight: +weight })),
              }
            : undefined
          return {
            config: { project: 'SHOP', environment: values.environment, driver },
            identity,
            route,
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
