import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Offline only. Use kubectl's own YAML reader on each rendered object.
export function kubectl(args: string[], input?: string) {
  return execFileSync('kubectl', ['--kubeconfig=/dev/null', ...args], {
    input,
    encoding: 'utf8',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  })
}
export function localManifests(rendered: string) {
  return rendered
    .trim()
    .split(/^---\s*$/m)
    .filter((doc) => doc.trim())
    .map((doc) =>
      JSON.parse(
        kubectl(['patch', '--local', '--type=merge', '-p', '{}', '-f', '-', '-o', 'json'], doc),
      ),
    )
}
