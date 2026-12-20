// Called only by the disposable loopback fixture, before it starts a real receiver.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Journal, type Entry } from '../apps/deployer/journal.ts'
import { hostDelivery } from '../apps/deployer/runtime/engine.ts'
import { render, runtimeDriver } from '../apps/deployer/runtime/drivers.ts'
import { replaceFile } from '../apps/deployer/runtime/platform.ts'
import { hostSettings } from '../apps/deployer/runtime/profile.ts'
import { asArtifact } from '../packages/contracts/images.ts'
import { event, signedRequest, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import { until } from './runtime-lab-support.ts'

class InterruptedJournal extends Journal {
  override composeCheckpoint(entry: Entry, phase: 'replacing' | 'submitting', identity: string) {
    if (phase === 'submitting') throw Error('Fixture interruption before compose up')
    return super.composeCheckpoint(entry, phase, identity)
  }
}

export async function checkComposeInterruption(root: string, before: string, after: string) {
  const { profile, spec, secrets } = hostSettings(root)
  assert.equal(profile.kind, 'compose')
  assert.equal(spec.project, 'LAB')
  assert.ok(profile.repository.startsWith('127.0.0.1:'))
  const { runtime } = spec
  const driver = runtimeDriver(profile, spec)
  const live = await until(async () => {
    const reading = await driver.read().catch(() => undefined)
    return reading?.healthy ? reading : undefined
  })
  assert.ok(live.compose)
  const order: Deployment = {
    runtime,
    action: 'deploy',
    artifact: asArtifact(after, runtime),
    fallback: asArtifact(before, runtime),
    project: spec.project,
    environment: spec.environment,
    requirement: 'LAB-1',
    attempt: randomUUID(),
    release: randomUUID(),
  }
  const { body, headers } = signedRequest(
    event(
      order.project,
      order.attempt,
      'release.deploy.requested',
      order.requirement,
      new Date().toISOString(),
      order,
    ),
    secrets().signingKey,
  )
  const file = join(root, 'interruption.sqlite')
  const first = new InterruptedJournal(file, spec)
  const signal = new AbortController().signal
  try {
    const claim = hostDelivery(spec, secrets, first, driver).accept(Buffer.from(body), headers)
    const result = await claim.start!(signal)
    assert.equal(result.state, 'uncertain')
    assert.equal(result.host?.compose?.phase, 'replacing')
    assert.equal(await readFile(profile.override, 'utf8'), await render(profile, spec, after))
    await assert.rejects(driver.read(), /Override drift/)
  } finally {
    first.close()
  }
  await replaceFile(
    profile.override,
    await render(profile, spec, after),
    await render(profile, spec, before),
  )
  const restored = await driver.read()
  assert.notEqual(restored.identity, live.identity)
  assert.equal(restored.compose?.baseline, live.compose.baseline)
  const second = new Journal(file, spec)
  try {
    const result = await hostDelivery(spec, secrets, second, driver).recover(
      order.attempt,
      signal,
      true,
    )
    assert.equal(result.state, 'settled')
    assert.equal(result.report?.success, false)
    assert.equal(second.active(), undefined)
    const final = await driver.read()
    assert.ok(final.healthy)
    assert.equal(final.identity, restored.identity)
    assert.equal(final.compose?.baseline, live.compose.baseline)
  } finally {
    second.close()
  }
  console.log(
    'PASS compose override interruption, journal restart, confirmed unchanged and failure receipt',
  )
  return order.attempt
}
