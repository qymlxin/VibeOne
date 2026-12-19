# Private distribution and offline administration

An enterprise host with Docker and Compose should be able to initialize and maintain an instance without a second Node installation. Retain previous snapshot and pilot package verification. Refer to [Docker multi-platform builds](https://docs.docker.com/build/building/multi-platform/), [Buildx platform selection](https://docs.docker.com/reference/cli/docker/buildx/build/), [Docker image save](https://docs.docker.com/reference/cli/docker/image/save/), [OCI labels](https://github.com/opencontainers/image-spec/blob/main/annotations.md) and the [official Node Docker image](https://github.com/nodejs/docker-node). No changes to product pages.

Include an explicit allowlist of host administration scripts in the service image with the existing server dependencies. No SDK runner, model keys, host deployment receiver, review credentials, socket mount or package manager is needed for offline operations. The helper runs only approved admin commands under the current non-root account with a read-only container, no external network by default, and explicit, separate instance and transfer folders. Service lifecycle remains under the existing deployment owner. Recreate the service container after replacing bind-mounted configuration files. Operations that require a service stop keep the same exclusive lease.

Build one archive per Linux target (`linux/arm64` or `linux/amd64`) from the exact same Git revision, using a distinct local image tag for each. Compile the platform-neutral web bundle on the build host. Install runtime dependencies for the target platform. Validate version, revision, platform and image ID before and after saving. Never push an image or replace a local tag. Require a new output directory with a bounded manifest and exact file allowlist. Support an independently trusted revision and checksum list fingerprint at verification. Include the bilingual quick start, customer acceptance record and offline helper. Keep legacy v1 verification.

On an isolated host exercise a native image and an emulated build where available. Verify network-free configuration, startup and authenticated writes, refusal of live mutations, backup and restoration, persisted data after container replacement, and absent coding SDKs. Separate native from emulated evidence. No test substitutes for customer networking, architecture, vendor credentials, licensing, signing or independent acceptance.

## Disclose third-party components in delivered builds

### Questions for a reviewer

Keep six [npm lockfile inventories](https://docs.npmjs.com/cli/v10/commands/npm-sbom/) for the selected workspaces. They describe resolved dependencies and can include optional platforms. A reviewer also needs the notices for code actually sent to the browser and the software bill of materials (SBOM) of the saved service image. Review these separately.

### Browser artifacts

Use the [Vite license report](https://vite.dev/config/build-options.html#build-license) for rendered chunks and original asset paths for the two variable fonts omitted by this report. Emit `THIRD_PARTY_NOTICES.json` beside `index.html`. For each offline page take contributing inputs from the [esbuild metafile](https://esbuild.github.io/api/#metafile), retain local package notice texts and encode a non-executable JSON block inside the file. No dependency URLs, telemetry or new controls at runtime. Preserve content policy pins, brand and existing interactions.

Stop a build if a contributing package lacks readable notice text. Check the [font notices](https://openfontlicense.org/open-font-license-official-text/), React and icon attribution, deduplication, embedded markup escaping and isolation between bundles. Validate offline operation in Chromium and request the deployed JSON as a fresh visitor.

### Optional inventory of a saved image

For a distributor who chooses `--with-image --image-sbom`, [Syft](https://github.com/anchore/syft) reads only the [local Docker archive](https://oss.anchore.com/docs/guides/sbom/scan-targets/) after save. Turn off update checks and remote enrichment. Never pull or start the image for this check. Include the [CycloneDX JSON](https://oss.anchore.com/docs/guides/sbom/formats/) under `sbom/service.cdx.json` in `io.vibeone.release.v3`. Bind it to the archive SHA-256, expected image ID, architecture and source revision. Confirm both OS and application packages, exclude coding engines from the server and retain the scanner version.

Verification uses no scanner. Support `--image-sbom` as a buyer requirement, reject a missing or mismatched report, and use an independently supplied checksum pin. Preserve earlier strict file sets including releases without an image. Exercise a network-isolated scan, swapped reports and both Linux targets. A scanner inventory cannot establish completeness, vulnerability status or redistribution rights. Leave approval to the owner of each deployment and keep project licensing unchanged.

## Optional offline verification of the distributor

Use the existing [OpenSSH detached signature protocol](https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig) and the [allowed signers](https://man.openbsd.org/ssh-keygen) workflow also used by [Git](https://git-scm.com/docs/git-config#Documentation/git-config.txt-gpgsshallowedSignersFile). The signing authority signs the exact bytes of `SHA256SUMS` with `ssh-keygen -Y sign` under the namespace `vibeone-release`. The key, signature, trust policy and any revocations stay outside the package. No server, model, publisher or VibeOne process receives the private key.

`release:verify` accepts an external `--signature`, exact `--signer` and independently provisioned `--allowed-signers` together. Optionally apply `--revoked-keys`. Check the same bounded checksum bytes that are matched to every package file. Use `-Y verify` with a fixed namespace and explicit identity. Reject incomplete options, malformed files, untrusted or revoked identities and signature errors without printing supplied content. Continue checking the independent commit, architecture, digest and inventory where requested.

Previously verified unsigned packages retain their original behavior. The command must report whether it verified a signature. No claim of freshness, provenance of a build environment, release approval or timestamping. Test only with disposable local keys, including wrong namespace, altered checksums, wrong principal and explicit revocation. No interface changes.

## Identify the 0.3.0 release

Build each Linux image and its source archive from a single reviewed revision. The workspace, six product packages and their [npm lockfile entries](https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json) carry the same product version. Check exported OpenAPI metadata. The service and recovery [Helm charts](https://helm.sh/docs/topics/charts/) each have separate chart and application versions. Ship both charts at 0.3.0 and check their quoted application version against the product in the release tests. Recheck archive and registry identities independently for each architecture.

Retain existing plugin event names and payload versions. Keep 0.2.0 fixtures for backward verification and rehearse the database upgrade from its original package. Record customer-specific SDK, channel, storage, licensing, support and signature obligations separately. Source verification or a local rehearsal cannot establish customer acceptance.

## Import public schemas with common validators

An independent Draft 2020-12 check rejected the Unicode property escapes exported for acceptance text and monitoring label values. Follow the [JSON Schema interoperability advice](https://json-schema.org/understanding-json-schema/reference/regular_expressions) and [Zod JSON Schema metadata](https://zod.dev/json-schema). Keep the exact Unicode checks in the shared runtime validators, including ignored characters, lone surrogates and the allowed label alphabet. Publish portable structural checks with a short description of further runtime constraints. Preserve the Prometheus code-point limit, including supplementary letters. Test both the standalone commands and the embedded OpenAPI copy plus setup and project schemas. No changes to saved data, payload shapes or UI.

## Verify the same image across Docker stores

The ARM64 0.2.0 handoff recorded a platform index ID. Loading the exact archive into a classic Docker 26 store returned the selected configuration ID. [Moby’s containerd inspection](https://github.com/moby/moby/blob/master/daemon/containerd/image_inspect.go) reports the target digest. The [OCI layout](https://github.com/opencontainers/image-spec/blob/main/image-layout.md), [manifest](https://github.com/opencontainers/image-spec/blob/main/manifest.md) and [configuration](https://github.com/opencontainers/image-spec/blob/main/config.md) define the links between the index, manifest, config, compressed descriptors and uncompressed layers. Tags or a matching version alone cannot settle an ID difference.

Deliver an independent, optional Python standard library verifier for the existing 0.2.0 and 0.3.0 handoffs without altering published bytes. Require independent pins for checksums, full source revision and Linux platform. This complements whole-package and publisher checks. Before load, verify the archive in place, never extract it, select exactly one executable manifest and validate the entire ordered layer chain. Do not treat attached provenance as an executable platform or as a verified publisher signature.

After loading, optionally read a fresh [Docker inspect](https://docs.docker.com/reference/cli/docker/image/inspect/) result from a pipe. Require both IDs to belong to that selected chain. Verify local tag, labels, unprivileged user, OS, architecture and every ordered root filesystem layer. Reject duplicates, links, ambiguous platforms, incorrect pins, drift or incomplete evidence with bounded, redacted errors. Use no daemon writes, shell commands, downloads, customer data or key access. Test configuration and index stores, false positives, tampering, and actual import and upgrade of the prior image.
