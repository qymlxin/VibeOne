import { join } from 'node:path'
import { sha256 } from '../../../packages/contracts/runtime.ts'
import { control } from '../control.ts'
import { serveReceiver } from '../listener.ts'
import { read } from '../settings.ts'
import { hostDelivery, inspectHost } from './engine.ts'
import { containerRecovery } from './reconcile.ts'
import { runtimeDriver, render } from './drivers.ts'
import { hostSettings, resolveHost } from './profile.ts'
import { packBundle, stageBundle } from './bundles.ts'
import { exportTraffic, packTraffic } from './traffic.ts'

function json(value: unknown) {
  console.info(JSON.stringify(value, null, 2))
}
async function main() {
  process.umask(0o077)
  const [command, root, arg, flag, ...rest] = process.argv.slice(2)
  if (!root || !command || rest.length) throw Error('Arguments')
  if (command === 'pack' && arg && !flag) {
    console.info(await packBundle(root, arg))
    return
  }
  if (command === 'pack-route' && arg && flag) {
    console.info(await packTraffic(root, arg, flag))
    return
  }
  if (command === 'stage' && arg && flag) {
    await stageBundle(root, join(arg, 'releases'), sha256.parse(flag))
    console.info(flag)
    return
  }
  if (
    (command === 'target' && !arg) ||
    ((command === 'render' || command === 'traffic') && arg && !flag)
  ) {
    const { profile, spec } = resolveHost(JSON.parse(read(join(root, 'config.json'), 65536)))
    if (command === 'target') json(spec.runtime)
    else if (command === 'traffic' && 'pools' in profile)
      json(await exportTraffic(spec, profile, sha256.parse(arg)))
    else if (command === 'traffic') throw Error('Only gateways can export traffic policies')
    else process.stdout.write(await render(profile, spec, sha256.parse(arg)))
    return
  }
  const { profile, spec, secrets } = hostSettings(root)
  if (command === 'check' && !arg) {
    json({
      project: spec.project,
      environment: spec.environment,
      runtime: spec.runtime,
      port: spec.port,
    })
    return
  }
  const driver = runtimeDriver(profile, spec)
  if (command === 'inspect' && !flag) {
    const status = await inspectHost(
      spec,
      driver,
      arg === undefined ? undefined : sha256.parse(arg),
    )
    json(status)
    if (!status.healthy) process.exitCode = 1
    return
  }
  if (
    !['serve', 'recover', 'status', 'reconcile', 'restore'].includes(command) ||
    (['recover', 'reconcile', 'restore'].includes(command) && !arg) ||
    (arg && (command === 'serve' || !/^[a-f0-9-]{36}$/.test(arg))) ||
    (command === 'restore'
      ? !flag?.startsWith('--approve=')
      : flag && (command !== 'recover' || flag !== '--verified-unchanged'))
  )
    throw Error('Invalid invocation')
  await control({
    root,
    spec,
    command,
    attempt: arg,
    verified: flag === '--verified-unchanged',
    local: async (journal) => {
      if (!arg || (profile.kind !== 'docker' && profile.kind !== 'podman'))
        throw Error('Expected a standalone container')
      const recovery = containerRecovery({ journal, profile, spec, attempt: arg })
      const result =
        command === 'restore'
          ? await recovery.restore(sha256.parse(flag?.slice('--approve='.length)))
          : await recovery.preview()
      json(result)
      if (result.decision.action === 'manual-review') process.exitCode = 1
    },
    listen: (journal) =>
      serveReceiver(spec.port, hostDelivery(spec, secrets, journal, driver), console.info, {
        secrets,
        read: (digest, signal) => inspectHost(spec, driver, digest, signal),
      }),
    recover: (journal, ...params) =>
      hostDelivery(spec, secrets, journal, driver).recover(...params),
  })
}
main().catch(() => {
  if (process.argv[2] === 'restore')
    console.error(
      'Restoration not confirmed. Keep the receiver stopped, verify pending operations and reconcile again. Do not retry the approval.',
    )
  console.error(
    'Runtime unavailable. Check the arguments, private configuration, local service, staged versions and exclusive receiver lease.',
  )
  console.error(
    'Usage: runtime pack SOURCE LAYOUT | pack-route TEMPLATE CANDIDATE LAYOUT | stage LAYOUT HOME DIGEST | (target|render|traffic|check|inspect|serve|status|recover|reconcile) DIRECTORY [DIGEST or ATTEMPT] [--verified-unchanged] | restore DIRECTORY ATTEMPT --approve=SHA256',
  )
  process.exitCode = 1
})
