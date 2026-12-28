# Optional execution-node source archive

[简体中文](node-kit.zh-CN.md) · [Existing node](execution-node.md) · [Components](../../adr/0004-chat-hosts.md) · [Operator instructions](../../../deploy/chat/node-kit/README.md)

## Deployment boundary

Let an operator install the existing chat execution node without installing the monorepo, browser build tools, Electron or the delivery service. Keep the personal Rust Host, Go server Host, clients and optional execution process independent. This is a build-time packaging change only. No new Host protocol, App permission, service, model provider, endpoint, binary override, automatic startup or runtime change.

The [Codex TypeScript SDK](https://developers.openai.com/codex/sdk/) and [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/quickstart) are the only engine packages called by our node. Use [Node.js 22.18 or later with TypeScript stripping](https://nodejs.org/docs/latest-v22.x/api/typescript.html), matching the repository. The operator installs the pinned packages, including their required peers and applicable official platform packages, in a separate directory under an isolated account. Do not distribute third-party packages, model runtimes, access keys, OAuth data, credentials, session files or machine settings.

## Offline assembly

The package job creates a private, empty, ordinary absolute directory. Call `await prepareNodeKit(dir)` from [the builder](../../../scripts/chat-node-kit.mjs) and pass the returned relative file list directly to the existing archive step. Validate the destination, read bounded regular files with no links, preflight all inputs and use exclusive writes. The caller owns cleanup if the build fails. Never archive a directory recursively. Do not run npm, execute copied source, contact a registry or read environment settings during assembly.

Only these 14 paths may enter the archive.

- `README.md` and `README.zh-CN.md` are the operator guides.
- A private `package.json` declares ES modules, the required Node version and the exact three direct dependencies from [the runner](../../../apps/runner/package.json). No lifecycle or start scripts.
- A standalone [npm version-three lock](https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json/) retains the reachable entries from [the repository lock](../../../package-lock.json). Begin with `@openai/codex-sdk`, `@anthropic-ai/claude-agent-sdk` and `zod`. Resolve nested dependencies before hoisted ones. Include required peers, ordinary dependencies and all platform-specific optional packages. An optional peer alone does not cause inclusion. Preserve exact registry URLs and SHA-512 integrity values. Reject mismatches, workspace links, arbitrary registries, absent required nodes and unsupported lock shapes. Check package references even for optional peers, reject command entries outside the package’s own `bin/` directory, and require locked platform packages for both SDKs on macOS and Linux for arm64 and x64. A dependency change needs source and packaging review.
- Under `chat/` copy [the original files](../../../apps/runner/chat) byte for byte. The fixed names are `claude.ts`, `codex.ts`, `decisions.ts`, `doctor.ts`, `host.ts`, `main.ts`, `node.ts`, `public.ts`, `session-roots.ts` and `settings.ts`. Adding another import may require extending and testing the list. Never search user, runtime or provider directories.

## Verification

Run `node --test scripts/chat-node-kit.test.mjs` without installed workspace dependencies. Check repeatable output, exact contents, source parity, nested packages, optional platforms, broken inputs, links, collisions and unrelated files. Also run the staged `--doctor` in a disposable directory without installed dependencies. It must flag both SDK imports, leave the kit unchanged and never start an installer. Use a clean checkout trusted by the release operator. The outer archive checksum must be verified before installation.

Exercise installation separately with `CHAT_NODE_KIT_INSTALL=1 node --test scripts/chat-node-kit.test.mjs`. This explicit test uses [npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/) in a disposable directory and requires npm registry access on a cold cache. Use an isolated home and synthetic nonworking credentials. Exercise [offline diagnostics](node-doctor.md) with `node --experimental-strip-types chat/main.ts --doctor` under restricted file permissions, then run `node --experimental-strip-types chat/main.ts --check`. Check missing keys, each engine separately and both together, no secret output, no Host polling and no session files. This is a configuration exercise. It establishes neither provider access nor billing, platform support on untested machines or live operation.

### Prototype evidence

Before implementation, a private macOS arm64 installation with Node 22.22.0 and npm 10.9.4 projected 120 of the repository’s 458 non-root lock entries. A cold install restored 108 packages, including the matching official platform packages. The four configuration cases above passed with an empty workspace and state, and a loopback listener recorded no connections. Counts describe this lock revision only. Never use this probe to run a provider request.
