import type { TestContext } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MergeTarget } from '../packages/contracts/merge.ts'
import { digest } from '../scripts/review-local.ts'

export function reviewFiles(t: TestContext, provider: MergeTarget['provider'] = 'github') {
  const dir = mkdtempSync(join(tmpdir(), 'vibeone-git-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const repo = join(dir, 'local clone'),
    from = join(dir, 'runner'),
    ticket = join(dir, 'ticket.json')
  mkdirSync(repo)
  mkdirSync(from)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=' + devNull,
        '-c',
        'user.name=Review',
        '-c',
        'user.email=review@example.org',
        ...args,
      ],
      {
        cwd: repo,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull },
      },
    ).trimEnd()
  const source = 'review/SHOP-1'
  git('init', '-q', '--initial-branch=main')
  writeFileSync(join(repo, 'old.txt'), 'old\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  const base = git('rev-parse', 'HEAD')
  git('switch', '-q', '-c', source)
  writeFileSync(join(repo, 'old.txt'), 'reviewed\n')
  writeFileSync(join(repo, 'new.txt'), 'new\n')
  git('add', '.')
  git('commit', '-q', '-m', 'review')
  const commit = git('rev-parse', 'HEAD'),
    tree = git('rev-parse', 'HEAD^{tree}')
  const patch = git('diff', '--binary', '--full-index', '--no-renames', base, commit) + '\n'
  const checkpoint = { base, tree, files: 2 }
  const target: MergeTarget = {
    provider,
    projectId: 88,
    projectUrl:
      provider === 'github'
        ? 'https://github.com/Example/orders'
        : 'https://git.example/group/team/orders',
    branch: 'main',
  }
  const data = { format: 1 as const, requirement: 'SHOP-1', target, checkpoint }
  const manifest = {
    format: 1,
    requirement: 'SHOP-1',
    project: 'SHOP',
    ...checkpoint,
    sha256: digest(patch),
  }
  writeFileSync(ticket, JSON.stringify(data))
  const changes = join(from, 'changes.patch'),
    record = join(from, 'manifest.json')
  writeFileSync(changes, patch)
  writeFileSync(record, JSON.stringify(manifest))
  return {
    dir,
    inputs: { repo, from, ticket, source },
    git,
    data,
    manifest,
    changes,
    record,
    patch,
    commit,
  }
}
