# Repeatable private pilot handoff

A deployment administrator needs the same source revision, prototype, API contracts and dependency inventory as the team running acceptance. Use the [Git commit archive](https://git-scm.com/docs/git-archive) as the input. [npm sbom](https://docs.npmjs.com/cli/v10/commands/npm-sbom/) can read the lockfile by workspace. [CycloneDX](https://cyclonedx.org/docs/1.5/json/) identifies components by unique references. [Syft](https://github.com/anchore/syft) illustrates the separate use of an image inventory to cover system packages. [Docker save](https://docs.docker.com/reference/cli/docker/image/save/) provides an optional local image for a matching architecture.

## Boundaries

- A local command takes a new output directory and an optional image flag. It selects a single committed revision, rejects tracked changes and uses a fixed set of product paths. Exclude personal tools, old issue folders, live instances, keys and installed packages. Check the tracked paths for unexpected links, generated data and known secret filenames before extraction. A human still reviews all committed content before sharing.

- Rebuild the standalone preview and export setup, project, command and OpenAPI documents inside the extracted source. Use locked installs with lifecycle scripts disabled. No application credentials, provider calls, active tenant, container engine by default, publication or signing. This adds no new application interface. Reuse the independently verified prototype and the approved four-bar mark.

- Assign the product version to each private workspace and the standalone study. Export pre-build CycloneDX JSON for server, web, runner, deployer, plugin SDK and study from their lockfiles. Exclude development dependencies. Optional packages for other platforms can be present. Preserve the original inventory metadata. Merge matching component identities only when metadata and dependency edges agree apart from installation paths, retaining those paths. Reject dangling or ambiguous references, a version mismatch or coding runtime dependencies outside the runner.

- Write a revision manifest, the two quick starts and SHA-256 digests for every payload. Verify digest and completeness locally. For optional host-platform service images record the image ID, OS, architecture and revision, then validate loading in a disposable engine. The checksums verify copy integrity. Use a trusted separate channel for provenance. Third-party terms, security review, signing, actual image software inventory and publication remain separate release activities.

## Acceptance

Test missing versions, duplicate paths and conflicting records, incomplete graphs, component isolation, unsafe archive paths, new-directory semantics and tampering. Unpack outside Git, install, compile, run the tests, verify the contracts and load the standalone preview. Exercise the optional image with fresh local credentials and a persisted requirement across container replacement. Existing output must survive retries.

## A recorded trial using a single requirement

A buyer should be able to follow a single change from the original messages through a failed check and a recovered service. Use the real delivery controls, including the return and retry paths. Follow [Playwright video capture](https://playwright.dev/docs/videos), the [W3C media accessibility guidance](https://www.w3.org/WAI/media/av/) and the contextual work views reviewed in [Orca](https://github.com/stablyai/orca). Use a disposable store with the standard synthetic demo data. Prevent outbound browser requests. Never write to the user’s running demo or invoke a model, production release or messaging channel.

Present the unmodified desktop application in a 1600 × 900 video. Reserve a separate strip at the bottom for a chapter number, short stage name, one legible Chinese sentence and an explicit local-demo label. Preserve the original four-bar mark. Use a dark background with light text and a quiet accent. Show the controls for several seconds before moving on. Include a text alternative, without synthetic voices or success claims for the external steps.

Check a sample frame before recording. Replay the whole path, assert the requirement number and source count, show a blocked dependency or failed check, verify the disabled action after an incident, observe the recheck after recovery and reload the archive. Verify the downloaded record’s checksum. Inspect the encoded frames and timing and ensure no screen content is covered. The video and trial data stay outside the repository and both installation packages.
