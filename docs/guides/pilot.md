# Prepare a private company pilot

[简体中文](pilot.zh-CN.md) · [Design](../design/delivery/pilot.md) · [Company setup](install.md) · [Operations](operations.md)

## Build on a trusted machine

Use a reviewed Git checkout on macOS or Linux with Git, tar, Node.js 22.18 or later and npm 10 or 11. Run the following commands from the repository root. Choose a new directory whose parent already exists. The preparation step installs server and prototype dependencies in a temporary extraction with lifecycle scripts disabled. Use a trusted registry or warm cache. No actual company configuration is needed.

```sh
npm ci
npm run check
npm run verify:integrations
npm run pilot:pack -- --dir ../VibeOne-pilot
npm run pilot:verify -- --dir ../VibeOne-pilot
```

The source comes from one commit. Tracked changes, unexpected links, common credential filenames and existing destination directories stop the operation. Untracked changes are ignored. The archive includes first-party source, examples, tests, current documentation, project memory and prototype sources. Review the entire contents before sharing. The excluded personal tooling, old issue folders and historical desktop archive remain in the Git repository.

## Optional Linux service image

For a recipient with a matching Docker platform, use the following variant on a dedicated builder. This uses the current Docker context, may download build dependencies and leaves a local `vibeone:<version>-<12-character-commit-prefix>` tag. An existing tag blocks the build. Choose a fresh builder for repeated builds. Nothing is pushed.

```sh
npm run pilot:pack -- --dir ../VibeOne-with-image --with-image
npm run pilot:verify -- --dir ../VibeOne-with-image
```

`service.tar` includes the web application and API. The image excludes coding agents and the privileged deployment receiver. Match `manifest.json` to the local image ID, OS, architecture and revision label. The supplied Compose recipe initializes a single owner in a separate directory. Use the installation guide for a company template and separate reviewers.

## Review and receive

- Compare `manifest.json` with the approved Git revision. `VibeOne.tar.gz` extracts to `VibeOne/`. Check `preview.html` offline, then exercise the real server and a representative workflow in a test installation. The four documents in `contracts/` describe the public API, project configuration, company setup and project commands.

- The six files in `sbom/` are pre-build CycloneDX software bills of materials generated with [npm sbom](https://docs.npmjs.com/cli/v10/commands/npm-sbom/). They describe each workspace separately. They omit development dependencies and system packages. They can include optional binaries for other platforms. Timestamps and inventory serial numbers change with each run. A source revision alone cannot guarantee identical images across builds.

- Check `SHA256SUMS` independently, confirm provenance over a trusted channel and review licenses and the actual runtime image before external delivery. No signing, publication, customer credentials or permission to redistribute are included. Send the verified bundle using your own distribution process. Keep private tenant templates and credentials separate. Follow the bilingual `README` inside the package. If verification fails, obtain a new copy. Never fix a failed verification by replacing the checksum list.
