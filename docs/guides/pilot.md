# Prepare a private release

[简体中文](pilot.zh-CN.md) · [Design](../design/delivery/pilot.md) · [Company setup](install.md) · [Operations](operations.md)

## Review a GitHub Actions build

On the run page for [Delivery workspace](../../.github/workflows/ci.yml), check the event, revision and result of every job. A pull request normally tests the proposed merge commit. Choose the push run for the branch commit itself. Sign in to GitHub to download artifacts within seven days. The names start with `VibeOne-source`, `VibeOne-linux-amd64` or `VibeOne-linux-arm64` and end with the full commit and attempt number.

The source ZIP contains the preview, setup guide and source kit directly. Each Linux ZIP contains a gzip archive and its checksum file. After unzipping, compare the gzip file with the archive digest from the job summary. Use the separate checksum-list digest for verification. Each job downloads its own upload and checks it again. A failed run may still have partial artifacts. Use only a complete successful run for review.

These unsigned artifacts are visible to repository readers. Never include private information. Obtain independent approval and trusted digests before customer delivery. The recorded pilot digests apply only to those exact earlier files.

## Build on a trusted machine

Use a reviewed Git checkout on macOS or Linux with Git, tar, Node.js 22.18 or later and npm 10 or 11. Run the following commands from the repository root. Choose a new directory whose parent already exists. The preparation step installs server and prototype dependencies in a temporary extraction with lifecycle scripts disabled. Use a trusted registry or warm cache. No actual company configuration is needed.

```sh
npm ci
npm run check
npm run verify:integrations
npm run release:pack -- --dir ../VibeOne-release
npm run release:verify -- --dir ../VibeOne-release
```

The source comes from one commit. Tracked changes, unexpected links, common credential filenames and existing destination directories stop the operation. Untracked changes are ignored. The archive includes first-party source, examples, tests, current documentation, project memory and prototype sources. Review the entire contents before sharing. The excluded personal tooling, old issue folders and historical desktop archive remain in the Git repository.

## Optional Linux service image

For a recipient with a matching Docker platform, use the following variant on a dedicated builder. This uses the current Docker context, may download build dependencies and leaves a local `vibeone:<version>-<12-character-commit-prefix>` tag. An existing tag blocks the build. Choose a fresh builder for repeated builds. Nothing is pushed.

```sh
npm run release:pack -- --dir ../VibeOne-with-image --with-image
npm run release:verify -- --dir ../VibeOne-with-image
```

`service.tar` includes the web application and API. The image excludes coding agents and the privileged deployment receiver. [Verify the loaded image](image-verification.md) against the approved archive, OS, architecture, revision label and full layer list. The supplied Compose recipe initializes a single owner in a separate directory. Use the installation guide for a company template and separate reviewers.

## Review and receive

After independent verification, use [offline acceptance](offline-acceptance.md) to record checks by installation and revalidate the exported record against the approved build.

- After checksum verification, open `install.html` in an offline browser. It prepares Compose settings, Helm values or [native Linux service and proxy files](host-install.md) on this computer. To exercise downloads with an installed Playwright browser, run `npm run verify:installer -- ../VibeOne-release/install.html` from the trusted checkout. Keep downloaded settings outside the package. Never enter credential values.
- Compare `manifest.json` with the approved Git revision. `VibeOne.tar.gz` extracts to `VibeOne/`. Check `preview.html` offline, then exercise the real server and a representative workflow in a test installation. The four documents in `contracts/` describe the public API, project configuration, company setup and project commands.

- The six files in `sbom/` are pre-build CycloneDX software bills of materials generated with [npm sbom](https://docs.npmjs.com/cli/v10/commands/npm-sbom/). They describe each workspace separately. They omit development dependencies and system packages. They can include optional binaries for other platforms. Timestamps and inventory serial numbers change with each run. A source revision alone cannot guarantee identical images across builds.

- Check `SHA256SUMS` independently, confirm provenance over a trusted channel and review licenses and the actual runtime image before external delivery. No signing, publication, customer credentials or permission to redistribute are included. Send the verified bundle using your own distribution process. Keep private tenant templates and credentials separate. Follow the bilingual `README` inside the package. If verification fails, obtain a new copy. Never fix a failed verification by replacing the checksum list.

## Build one package per customer platform

For a repeatable choice of Linux target, use [Buildx](https://docs.docker.com/reference/cli/docker/buildx/build/) on a builder that supports the target. The explicit platform adds `-amd64` or `-arm64` to the tag. Run each build on a clean checkout of the same approved commit. Watch for an error exit or incomplete directory. Keep the printed digest for each platform in a separate trusted record.

```sh
npm run release:pack -- --with-image --platform linux/amd64 --dir ../VibeOne-amd64
npm run release:pack -- --with-image --platform linux/arm64 --dir ../VibeOne-arm64
```

On receipt use trusted verification code and the **full** approved Git commit and SHA-256 of the exact `SHA256SUMS` file supplied separately. Replace the two shell variables with independent lowercase hexadecimal values. Select the expected architecture or omit `--platform` for source-only handoffs. Repeat the check before importing a verified image. Follow the [image verification guide](image-verification.md) to check the imported ID, Linux architecture and the selected OCI chain.

```sh
npm run release:verify -- --dir ../VibeOne-amd64 --platform linux/amd64 \
  --revision "$APPROVED_COMMIT" --sha256 "$INDEPENDENT_DIGEST"
```

Each `io.vibeone.release.v2` or `io.vibeone.release.v3` package includes a blank [acceptance record](../../deploy/pilot/ACCEPTANCE.md). Copy it out before filling it in. Image packages also carry `manage.sh` for local administration with Docker. Use it from the verified directory as documented in its README. The `pilot:pack` and `pilot:verify` aliases still work and verification accepts `io.vibeone.pilot.v1` and `io.vibeone.release.v1` with their original file lists. Old handoffs do not contain the new tools. Review the [distribution design](../design/delivery/distribution.md).

## Diagnostics without Node

Use the verified image and [administration instructions](../../deploy/pilot/README.md) to collect or verify a [support report](support.md) without a running web server. `support collect` mounts the instance read-only and writes a new file in the transfer directory. `support verify` has only a read-only transfer mount. Both actions refuse `--online`.

## Review the contents of each build

A deployed web build serves `/THIRD_PARTY_NOTICES.json` as a static file. The `third-party-notices` JSON element in each standalone HTML file contains notices for that page. Review these records alongside the source and service dependencies.

For a customer who requires a post-build image inventory, prepare an isolated builder with a verified [Syft](https://github.com/anchore/syft/releases/tag/v1.58.0) executable on `PATH`. Tested with 1.58.0. Run the following for each target, adjusting the architecture, directory and independent digest. Do this in place of the ordinary image build to avoid reusing an existing tag.

```sh
npm run release:pack -- --with-image --image-sbom --platform linux/amd64 \
  --dir ../VibeOne-amd64
npm run release:verify -- --dir ../VibeOne-amd64 --image-sbom --platform linux/amd64 \
  --revision "$APPROVED_COMMIT" --sha256 "$INDEPENDENT_DIGEST"
```

The build scans the local `service.tar`. Release v3 adds `sbom/service.cdx.json` to the checksummed files. If the scan fails, inspect the builder for the exact tag before retrying on a clean builder. No package is published. The verifier checks the archived bytes, metadata, installed OS package architecture and selected application records locally without invoking Syft or Docker. Verify before loading. Keep the separately approved commit and digest outside the package.

Omitting the flag at build time keeps the v2 file set. The verifier always checks a declared v3 report. With `--image-sbom` it also rejects older packages. This inventory includes file records. Filter by component type when counting packages. Perform separate checks of the UI, selected SDK installation, deployment host, vulnerability reports and permissions to distribute.

## Optional offline signature on the checksum list

A package has no distributor signature by default. A publisher may use its own [OpenSSH signing authority](https://man.openbsd.org/ssh-keygen). Confirm the reviewed build and digest first. Keep all signing material and the detached signature outside the release directory. Run only on the authorized signing host with the approved key. Choose a new signature filename.

```sh
(
  set -euC
  umask 077
  ssh-keygen -Y sign -n vibeone-release -f "$SIGNING_KEY" \
    < ../VibeOne-amd64/SHA256SUMS > ../VibeOne-amd64.sig
)
```

On the receiving side, use an independently trusted checkout and `/usr/bin/ssh-keygen` with `-Y verify` support. Obtain the permitted identity and allowed signers file from your trust administrator through an independent channel. A policy line can take the form `distribution@example.org namespaces="vibeone-release" ssh-ed25519 PUBLIC_KEY_BASE64`. Substitute the approved identity and actual public key. Do not accept trust settings from a release or its sender without verification. Maintain key rotation and revocation separately.

```sh
npm run release:verify -- --dir ../VibeOne-amd64 --platform linux/amd64 --image-sbom \
  --revision "$APPROVED_COMMIT" --sha256 "$INDEPENDENT_DIGEST" \
  --signature ../VibeOne-amd64.sig --signer "$APPROVED_SIGNER" \
  --allowed-signers "$ALLOWED_SIGNERS" --revoked-keys "$REVOKED_KEYS"
```

Use ordinary files. The optional revocation file can contain revoked public keys, one per line, or an OpenSSH key revocation list. If the local policy has no revocation file, omit the full `--revoked-keys` pair. For earlier formats omit only `--image-sbom` and any inapplicable platform argument. Require exit status zero and `Verified OpenSSH signature` when a signature is agreed. `No distributor signature checked` only indicates an unsigned verification. A valid signature can be old. Pin the approved revision independently.

## Assemble the independent verification kit

The distributor can prepare a separate verifier for both 0.3.1 archives. Use a trusted local Git clone, POSIX and Python 3.9 or later. Approve two full 40-character commit IDs independently. `APPROVED_COMMIT` identifies the product used to build the images. `TOOLS_COMMIT` supplies the receiver, approved subjects, reports and instructions. Run the packaging script from the reviewed tools revision in a clean checkout. Choose a new private output directory outside the repository. The two commits and their trees must already be available locally.

```sh
(
  set -eu
  umask 077
  : "${APPROVED_COMMIT:?approved product revision}"
  : "${TOOLS_COMMIT:?approved verifier revision}"
  : "${OUTPUT:?new directory outside the checkout}"
  test "$(git rev-parse HEAD)" = "$TOOLS_COMMIT"
  test -z "$(git status --porcelain)"
  mkdir "$OUTPUT"
  python3 -I scripts/package_verification.py \
    --release "$APPROVED_COMMIT" --tools "$TOOLS_COMMIT" --parent "$OUTPUT"
)
```

The program reads regular files directly from the specified commits. It checks the shared source and both architecture records against the bilingual reports. It creates a single new archive, prints its SHA-256 and refuses to overwrite. Rebuild in a different directory with the same toolchain and compare bytes before distribution. Keep the approved digest on an authenticated independent channel. The archive contains no installer, signing key, Node runtime or installed dependencies. A successful build does not sign either artifact.

Recipients should follow the [offline verification steps](../../deploy/verification/README.md) and compare the [verification report](release-0.3-verification.md) with the independent approval. Keep the verified supplement separate from the installer and from customer evidence. Release and acceptance signers have separate trust policies.

### Verified 0.3.1 supplement

The following values identify the unsigned local build. On the same host two independent builds matched byte for byte. The extracted verifier received and checked both installation archives on macOS and in an isolated Debian 13 network namespace. The Python step ran without Node on its path. The Node step used only built-in modules. A synthetic browser handoff exercised all 16 entries and rejected expired or revoked reviewers, a different environment and the other architecture’s record. Customer authorization and production sign-off are still pending.

```text
VibeOne-0.3.1-verification.tar.gz
bytes            39090
download SHA-256 7c004c94056b30b573cc8cadd397ee7d08f0b0368fd2d4d6b4be8561418dc0bf
APPROVED_COMMIT  9e6d190a280d79cc30179e3733d76f4d839d325b
TOOLS_COMMIT     1787b39958df7a5342b31c2aa4afed23b294059f
```
