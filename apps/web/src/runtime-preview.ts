import { useEffect, useRef, useState } from 'react'
import type { Environment, Probe, Requirement } from '../../../packages/contracts/model.ts'
import { artifactDigest, asArtifact } from '../../../packages/contracts/images.ts'
import type { RuntimeChange } from '../../../packages/contracts/runtime.ts'
import { request, failure, useApp } from './api.ts'

type Verified = { key: string; sample: string; change: RuntimeChange; expires: number }
export function useRuntimePreview(
  item: Requirement,
  environment: Environment | undefined,
  artifact: string,
) {
  const { url } = useApp()
  const [result, set] = useState<Verified>()
  const [busy, pending] = useState(false)
  const [error, fail] = useState('')
  const generation = useRef(0)
  const target = environment?.runtime,
    resource = environment?.runtimeResource
  const key = [
    url,
    item.id,
    item.version,
    environment?.id,
    resource,
    target?.profile,
    artifact,
  ].join(':')
  const selected = target && artifactDigest(artifact, target.package)
  useEffect(() => {
    generation.current++
    set(undefined)
    fail('')
    pending(false)
    return () => {
      generation.current++
    }
  }, [key])
  useEffect(() => {
    if (!result) return
    const timer = window.setTimeout(
      () => {
        set(undefined)
        fail('预检已超过 10 分钟，请重新核验。')
      },
      Math.max(0, result.expires - performance.now()),
    )
    return () => window.clearTimeout(timer)
  }, [result])
  async function check() {
    if (!target || !resource || busy || !selected) return
    const requestId = ++generation.current
    const expires = performance.now() + 600000
    pending(true)
    set(undefined)
    fail('')
    try {
      const probe = await request<Probe>(url + '/probes/' + resource + '/preview', {
        id: item.id,
        version: item.version,
      })
      if (generation.current !== requestId) return
      const runtime = probe.runtime
      if (
        probe.status !== 'healthy' ||
        !runtime?.candidate ||
        runtime.profile !== target.profile ||
        runtime.candidate.digest !== selected
      ) {
        fail(probe.summary || '无法核验部署目标，请稍后重试。')
        return
      }
      const { current, candidate } = runtime
      set({ key, sample: probe.id, expires, change: { current, candidate } })
    } catch (err) {
      if (generation.current === requestId) fail(failure(err))
    } finally {
      if (generation.current === requestId) pending(false)
    }
  }
  const verified = result?.key === key ? result : undefined
  return {
    preview: verified?.sample,
    fallback: target && verified ? asArtifact(verified.change.current.digest, target) : undefined,
    props: { selected, error, busy, check, change: verified?.change },
  }
}
