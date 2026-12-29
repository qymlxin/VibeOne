# Publishing reviewed chat Apps offline

[简体中文](portable-apps.zh-CN.md) · [App source checks](portable-author.md) · [Web App boundary](apps.md) · [Terminal client](portable-cli.md) · [Existing distribution practice](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/design/delivery/distribution.md)

## Boundaries

Keep the [original local directory workflow](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs) separate from loading or activating a package. A trusted builder uses the existing [staging process](../../../apps/web/chat/stage.mjs) on reviewed local App 0.1 sources. Ship its `catalog.json` and referenced `<digest>.mjs` files together in a dedicated directory. A deployment operator can verify or publish those bytes on macOS and Linux with `vibeone-chat`. No repository fetch, dependency install, source build, package execution, model connection or Host service is involved. The tool skips VibeOne key discovery and never opens an SSH home, agent socket or private signing key.

The release authority reviews the exact built JavaScript, requested capabilities, project visibility and manifest. It signs the original catalog bytes including any trailing newline using [OpenSSH detached signatures](https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig) with namespace `vibeone-chat-apps`. Provision the expected SHA-256 of the catalog through a separate trusted channel. An old valid signature alone cannot establish freshness. Operators keep the detached `.sig`, independent [allowed signers policy](https://man.openbsd.org/ssh-keygen#ALLOWED_SIGNERS) and optional public revocation list (`.pub` or `.krl`) outside the package and web root. Use a dedicated `allowed_signers` or `.signers` file with a narrow principal and namespace. For example, replace the placeholder with a provisioned public key.

```text
reviewer@example.org namespaces="vibeone-chat-apps" ssh-ed25519 PUBLIC_KEY_BASE64
```

## Review and publish

Use absolute paths to regular files and ordinary directories. No links, group or world writes, SSH configuration paths or writable trust files supplied by a package. The prepared web root must already have an `assets/apps/catalog.json` from a trusted web build. Keep web deployment access restricted to authorized operators. Make a recoverable copy before changes. Stop competing deployment tools and coordinate the same reviewed catalog on all replicas.

```sh
set -- --source "$REVIEWED_APPS" --signature "$RELEASE_SIG" \
  --signers "$APP_SIGNERS" --principal reviewer@example.org \
  --sha256 "$EXPECTED_SHA256" --revocations "$REVOCATIONS"
vibeone-chat plugins verify "$@"
vibeone-chat plugins publish "$@" --web "$WEB_ROOT"
vibeone-chat plugins publish "$@" --web "$WEB_ROOT" --apply --confirm "$REVIEWED_PLAN"
```

Use `--revocations` whenever your policy supplies one. The first command verifies the package. The second previews changes. Inspect the signer, catalog fingerprint, project scope, App IDs, versions, requested permissions, digests, additions, replacements and removals. Use the third command only after reviewing its specific confirmation digest. Confirmation binds the current catalog, exact package, signature, trust policy, principal and destination. A changed plan requires a new preview. An intentionally signed empty catalog removes discovery for all Apps. To roll back, repeat the process with a separately approved earlier package and fresh review.

## Safety and validation

- Use only `/usr/bin/ssh-keygen -Y verify`, an isolated temporary working directory, an empty inherited environment, a fixed namespace, explicit public files and exact catalog bytes. Refuse missing tools, invalid or revoked signatures, unexpected digests and malformed App contracts. Bound file sizes to 1 MiB per catalog and bundle, 32 App entries, and 1 MiB per public policy file. Read only referenced hash-named files.
- Verify all current and proposed package digests. Hold an exclusive directory lock when applying. Publish complete immutable files before [atomically replacing the catalog](https://docs.rs/rustix/latest/rustix/fs/fn.renameat.html) on the same filesystem. A failed preflight leaves the old catalog visible. A failed publication before the switch can leave additional unreferenced immutable files. Keep older bundles until open clients have retired. A failed directory sync after the switch requires an operator to inspect the current catalog and storage.
- `plugins list` shows public metadata. Web clients still review each version and explicitly activate it. [Browser integrity checks](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) confirm the fetched script bytes. Permissions describe App SDK access. Same-origin JavaScript can reach the page, so trusted code review and control of the deployed web root remain essential. The offline signature covers this deployment path. It cannot prevent a separate operator from replacing the served files.
- Before implementation, four locally staged examples and disposable signer fixtures verified the expected signature, rejection of changed bytes, wrong principal, wrong namespace and revoked keys. A temporary directory proved locking, immutable publication and atomic catalog replacement. Run `cargo test --locked --manifest-path crates/chat-cli/Cargo.toml`. No test needs an existing identity, key or network service.

## Single grant

Each package declares exactly one permission. Existing choices are `selection.read`, `composer.write` and `activity.read`. A [personal App](personal-apps.md) can instead declare `storage.local` for browser-local records scoped to the project, account and App, or `insights.read` for an anonymous project summary requested by the user. Review a permission change even if the script digest is identical. Combined grants, including both new permissions together, fail inspection and publication. The CLI never opens browser records or requests project insights for these Apps.
