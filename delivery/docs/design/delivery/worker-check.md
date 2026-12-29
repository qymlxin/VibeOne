# Offline SDK worker readiness

A project reserves capacity when work is queued. Its quota counts a role at assignment. A worker that advertises a broken checkout can waste that assignment. Check local prerequisites before polling and offer the same procedure as `npm run worker:check` for a deployment rehearsal.

## Command and effects

Read the usual settings including mounted secret files. Require a project, valid origin, separate bearer token and one or both provider credentials. Reject ambiguous sources, reused credentials and mounted keys inside either tree. Load the public [Codex SDK](https://developers.openai.com/codex/sdk/) and [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview) modules. Do not start an SDK session, invoke its binaries, query an account, poll the service, infer provider entitlements or send a prompt.

Resolve existing ancestors before creating a missing checkout root. Reject overlap with the trusted local source, including symlinks. Under that root, create a private temporary directory. Rehearse the same local [shallow clone](https://git-scm.com/docs/git-clone), origin removal and filtered [review index](code-review.md) as real work. Restrict Git to [local file transport and disable lazy fetching](https://git-scm.com/docs/git). Verify the initial tree, clean up on success or failure, and leave existing jobs untouched. A new empty checkout root may remain.

Report only project, enabled engines, diff policy and local success. Return a nonzero status with an actionable category on error. Never echo environment values, paths, Git stderr or key material. This is an operator command with no workspace UI change. It does not establish remote connectivity, validate API keys, guarantee future disk space or inspect all source files for secrets.

## Checks

Run with fake credentials against an unused local listener, an existing checkout and a clean temporary Git source. Assert zero requests, preserved files and no permanent rehearsal checkout. Cover unset and reused keys, broken secret files, invalid URL, nested roots and an empty repository. Install only the runner workspace using [npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/) in isolated Linux and repeat without provider traffic.
