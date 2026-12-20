export const quality = {
  key: 'QUALITY_KEY',
  source: 'https://ci.example.org/orders',
  package: 'orders',
  required: ['unit', 'integration'],
}
export const artifact = 'pkg:oci/orders@sha256%3A' + 'c'.repeat(64)
export function buildEvent(requirement: string, revision: number, id = 'build-55') {
  const type = 'dev.cdevents.build.finished.0.3.0',
    time = '2026-10-17T18:05:46.432Z'
  const { source } = quality
  return {
    specversion: '1.0',
    id,
    source,
    type,
    subject: 'Orders build ' + id,
    time,
    datacontenttype: 'application/json',
    data: {
      context: { specversion: '0.5.0', id, source, type, timestamp: time },
      subject: { id: 'Orders build ' + id, source, content: { artifactId: artifact } },
      customDataContentType: 'application/json',
      customData: {
        requirement,
        revision,
        commit: 'a'.repeat(40),
        url: 'https://ci.example.org/runs/55',
        checks: quality.required.map((name) => ({ name, status: 'passed' })),
      },
    },
  }
}
