import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { checkReview } from '../scripts/review-local.ts'
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, devNull } from 'node:os'
import { prepare, snapshot } from '../apps/runner/workspace.ts'
import { exportReview } from '../apps/runner/export.ts'
import { Runs } from '../apps/server/runs.ts'
import { parseBuild, acceptBuild } from '../apps/server/builds.ts'
import { releaseCommand } from '../apps/server/releases.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { Probes } from '../apps/server/probes.ts'
import { buildFinished } from '../packages/plugin-sdk/src/index.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import { loopback, scenario, type WithoutRef } from './fixtures.ts'
import { artifact, quality } from './build-fixture.ts'

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'core.hooksPath=' + devNull,
      '-c',
      'user.email=ci@example.org',
      '-c',
      'user.name=CI',
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: devNull,
        GIT_ALLOW_PROTOCOL: 'file',
      },
    },
  ).trim()

for (const format of ['sha1', 'sha256']) {
  test(
    'review export, Git ' + format + ' commit, CI match and archive use one root tree',
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'vibe-ci-'))
      t.after(() => rmSync(dir, { force: true, recursive: true }))
      const repo = join(dir, 'source'),
        root = join(dir, 'runner'),
        to = join(dir, 'export'),
        review = join(dir, 'review')
      mkdirSync(repo)
      git(repo, 'init', '--quiet', '--object-format=' + format)
      writeFileSync(join(repo, 'orders.txt'), 'initial version\n')
      git(repo, 'add', '.')
      git(repo, 'commit', '--quiet', '-m', 'initial')

      const url = await loopback(t, (_, reply) => reply.writeHead(200).end())
      let now = Date.now()
      const { id, ctx, store, project, advance, change, read, config } = scenario(
        t,
        {
          quality: { ...quality, requireRunnerTree: true },
          resources: [
            {
              id: 'probe',
              type: 'http',
              name: 'Stage',
              url,
              owner: 'operator',
              environment: 'stage',
            },
          ],
        },
        () => new Date(now).toISOString(),
      )
      advance('development')
      const queue = new Runs(store)
      const poll = () => queue.claim(project, 'fixture', ['codex'])
      assert.equal(poll(), null)
      store.atomic(() =>
        queue.command(ctx('developer'), {
          type: 'run.queue',
          role: 'backend',
          taskId: 'T-1',
          engine: 'codex',
          id,
          version: read().version,
        }),
      )
      const job = poll()!
      const checkout = await prepare(repo, root, job.requirement)
      // Controlled local fixture in place of a provider call. Everything from snapshot onward uses real Git.
      writeFileSync(join(checkout.cwd, 'orders.txt'), 'reviewed version\n')
      writeFileSync(join(checkout.cwd, 'orders.bin'), Buffer.from([0, 28, 54, 139, 255]))
      writeFileSync(join(checkout.cwd, '.env.local'), 'never-export-this')
      const { checkpoint } = await snapshot(checkout, false)
      assert.equal(checkpoint.files, 2)
      queue.finish(project, {
        id: job.id,
        lease: job.lease,
        steps: [],
        completion: { status: 'succeeded', result: { checkpoint, summary: 'fixture edit' } },
      })
      const manifest = await exportReview({
        repo,
        root,
        project: project.id,
        requirement: id,
        ...checkpoint,
        to,
      })
      git(dir, 'clone', '--quiet', '--no-local', repo, review)
      git(review, 'apply', '--index', join(to, 'changes.patch'))
      git(review, 'commit', '--quiet', '-m', 'reviewed changes')
      const commit = git(review, 'rev-parse', '--verify', 'HEAD^{commit}')
      const tree = git(review, 'rev-parse', '--verify', commit + '^{tree}')
      assert.notEqual(commit, manifest.base)
      assert.equal(tree, manifest.tree)
      const source = 'review/' + id + '-' + tree.slice(0, 12)
      git(review, 'branch', source, commit)
      const ticket = join(dir, 'web.json')
      const target = {
        provider: 'github',
        projectId: 12,
        projectUrl: 'https://github.com/Example/orders',
        branch: 'main',
      }
      writeFileSync(ticket, JSON.stringify({ format: 1, requirement: id, target, checkpoint }))
      const index = join(review, '.git', 'index')
      const before = readFileSync(index)
      assert.deepEqual(checkReview({ repo: review, ticket, from: to, source }), {
        ticket: { format: 1, requirement: id, target, checkpoint },
        source,
        commit,
        patch: manifest.sha256,
      })
      assert.deepEqual(readFileSync(index), before)
      assert.equal(git(review, 'status', '--porcelain'), '')
      for (const task of read().tasks)
        change(
          { type: 'task.move', taskId: task.id, status: 'done', evidence: 'Reviewed changes' },
          'developer',
        )
      const submit = (eventId: string, revision: string) => {
        const event = buildFinished(
          {
            id: eventId,
            time: new Date(now).toISOString(),
            source: quality.source,
            subject: 'orders fixture build',
          },
          artifact,
          {
            requirement: id,
            revision: read().version,
            commit: revision,
            tree: git(review, 'rev-parse', '--verify', revision + '^{tree}'),
            checks: quality.required.map((name) => ({ name, status: 'passed' })),
          },
        )
        return acceptBuild(
          store,
          project,
          parseBuild(JSON.parse(JSON.stringify(event)), {
            'content-type': 'application/cloudevents+json',
          }),
        )
      }
      assert.equal(submit('base-build', manifest.base).status, 'failed')
      const result = submit('reviewed-build', commit)
      assert.equal(result.status, 'passed')
      change(
        { type: 'review.submit', build: result.id, evidence: 'Reviewed actual patch' },
        'developer',
      )
      advance('release')
      const act = (cmd: WithoutRef<ReleaseCommand>) =>
        store.atomic(() => releaseCommand(ctx(), { ...cmd, id, version: read().version }))
      act({
        type: 'release.plan',
        environment: 'stage',
        artifact,
        fallback: 'previous',
        strategy: 'local fixture',
      })
      act({ type: 'release.decide', outcome: 'approve', reason: 'test only' })
      act({ type: 'release.dispatch' })
      act({
        type: 'release.receipt',
        attempt: read().releases[0]!.attempts[0]!.id,
        success: true,
        evidence: 'staging fixture',
      })
      now += 1000
      await new Probes().run(ctx('operator'), config, 'probe')
      act({ type: 'release.close', evidence: 'verified on loopback' })
      const { snapshot: archive } = readEvidence(ctx('viewer'), id)
      assert.equal(archive.builds.length, 1)
      assert.equal(archive.builds[0]?.commit, commit)
      assert.equal(archive.builds[0]?.tree, tree)
      assert.deepEqual(archive.builds[0]?.treeCheck, { run: job.id, expected: tree })
      assert.equal(archive.releases[0]?.buildId, result.id)
      const exported = JSON.stringify(archive)
      for (const forbidden of [
        dir,
        'orders.bin',
        'never-export-this',
        'fixture edit',
        'reviewed version',
      ])
        assert.ok(!exported.includes(forbidden))
      assert.equal(git(repo, 'status', '--porcelain'), '')
    },
  )
}
