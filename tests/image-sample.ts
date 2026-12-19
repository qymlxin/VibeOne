export function inventoryExample(
  revision: string,
  digest: string,
  arch = 'arm64',
  version = '0.2.0',
) {
  const target = {
    revision,
    version,
    image: { id: 'sha256:' + 'a'.repeat(64), os: 'linux', architecture: arch },
  }
  const report = {
    bomFormat: 'CycloneDX',
    specVersion: '1.7',
    metadata: {
      component: { name: 'service.tar', type: 'container', version: 'sha256:' + 'b'.repeat(64) },
      tools: { components: [{ type: 'application', name: 'syft', version: '1.58.0' }] },
      properties: [
        { name: 'syft:image:labels:org.opencontainers.image.revision', value: revision },
        { name: 'syft:image:labels:org.opencontainers.image.version', value: version },
        { name: 'vibeone:service:platform', value: 'linux/' + arch },
        { name: 'vibeone:service:image:id', value: target.image.id },
        { name: 'vibeone:service:archive:sha256', value: digest },
      ],
    },
    components: [
      { type: 'operating-system', name: 'debian' },
      { type: 'application', name: 'node' },
      { type: 'library', name: 'base-files', purl: 'pkg:deb/debian/base-files@1?arch=' + arch },
      { type: 'library', name: 'fastify', purl: 'pkg:npm/fastify@5' },
      {
        type: 'library',
        name: '@vibeone/server',
        version,
        purl: 'pkg:npm/%40vibeone/server@' + version,
      },
    ],
  }
  return { target, report }
}
