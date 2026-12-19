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
