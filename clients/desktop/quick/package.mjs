import { cp, copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkKit, populateKit } from '../../../scripts/chat-catalog-kit.mjs'
import { stageSdk } from './stage.mjs'
import { buildView } from './view.mjs'

export async function addPersonal({ root, dir, stage }) {
  const quick = join(dir, 'quick')
  await mkdir(quick)
  for (const file of [
    'entry.mjs',
    'workspace.mjs',
    'access.mjs',
    'checkout.mjs',
    'bridge.cjs',
    'detect.mjs',
    'lifecycle.mjs',
    'supervisor.mjs',
    'components.mjs',
    'integrity.mjs',
    'panel.mjs',
    'offline.mjs',
    'connection.cjs',
    'connection.mjs',
    'selector.mjs',
    'settings.mjs',
    'scratch.mjs',
    'setup.cjs',
  ])
    await copyFile(join(root, 'quick', file), join(quick, file))
  await buildView(join(quick, 'view'))
  const resource = join(stage, 'personal')
  await mkdir(resource)
  await copyFile(
    join(root, '../../crates/local-host/target/release/vibeone-local'),
    join(resource, 'vibeone-local'),
  )
  const web = join(root, '../../apps/web/chat/dist'),
    target = join(resource, 'web')
  await checkKit(web)
  await cp(web, target, { recursive: true })
  await populateKit(target)
  await checkKit(web)
  await writeFile(join(quick, 'release.json'), JSON.stringify(await stageSdk(resource)))
  return resource
}
