# Offline acceptance of a private deployment

[Distribution](distribution.md) · [Installer](installer.md) · [Acceptance template](../../../deploy/pilot/ACCEPTANCE.md)

One handoff needs both evidence about the release and decisions about a particular customer environment. [GitLab release evidence](https://docs.gitlab.com/user/project/releases/release_evidence/) ties evidence to a release. [Kiwi TCMS](https://github.com/kiwitcms/kiwitcms) tracks individual outcomes. [OSCAL assessment results](https://pages.nist.gov/OSCAL/learn/concepts/layer/assessment/assessment-results/) distinguish observations, findings and risks. Reuse those distinctions with a small private file format. The record is editable and unsigned. It does not implement OSCAL, certify a vendor, grant rights or authorize go-live.

## Identity and data

Add upgrade and reversal as a separate sixteenth row alongside recovery. The same sixteen checks appear on paper and in the offline tool. Each release build binds the manifest to the already checksum-covered installer as inert metadata. Preserve the pinned script, stylesheet hashes and offline policy. A developer build without metadata still prepares installation files. Only an identified release can save acceptance records. The prototype uses a separate marked exercise, whose records cannot be used as receipts.

Before opening any HTML, verify the package independently. Start with an environment code and the separately verified SHA-256 fingerprint of SHA256SUMS. No reading of adjacent files, network requests, telemetry, automatic storage or credentials. Keep the work in memory and explicitly download it outside the kit. Use the [File API](https://developer.mozilla.org/en-US/docs/Web/API/File_API/Using_files_from_web_applications) to restore a bounded JSON copy. Match release, fingerprint and environment, refuse an unknown version or extra fields and validate every entry before replacing anything. Do not combine different copies automatically.

All checks start pending. Append a bounded event to record a pass, blocker, agreed exclusion or reopening. A reviewer code and evidence reference identify an internal record. Blocked items need an owner, due date and reason. Exclusion and reopening also need a reason. Keep prior outcomes. Export an open-item list without personal text for handoff. Record timestamps in UTC. Summary counts always derive from the events. Even a fully resolved list still requires independent review.

The release verifier can check an exported record with separately supplied revision, digest and environment, plus existing signature, image and platform options. Revalidate the package itself first. Return aggregate counts without reviewer codes, evidence or free text. An explicit completeness check fails on pending work or blockers. Exclusions stay separate from passes and are subject to contract review.

## Offline UI and validation

Keep the four-bar header, theme and deployment form. Provide a keyboard-accessible installation and acceptance switch with independent state. Show the release version, architecture and exact identifiers, followed by a compact scope form. After starting, use a count strip and filterable, grouped list beside a focused editor. A phone uses list then detail with a return action. Distinguish status with words as well as color. A change requires an explicit outcome. Require confirmation before discarding in-progress edits or replacing a record. Show previous entries, focus the first invalid field, protect against stale file reads and retain the current work after a failure. A reload clears local data.

Before wiring, check the prototype at 320, 390, tablet and desktop widths in both themes. Include keyboard focus, empty filters, validation, blocked-to-passed and reopened checks, mismatched releases, error recovery and downloads. Then verify a real packaged source-only release and both image platforms, no network, exact metadata, unchanged installation downloads and the independent verifier.

## Verify the final record outside the product

In an offline Chrome exercise, a complete record for each 0.3.0 architecture passed the release verifier and a blocked, reopened or wrong-scope record failed. Two different sets of exclusions can still have the same count. A reviewer needs to check the exact file and the agreed scope again when it changes hands. [GitLab release evidence](https://docs.gitlab.com/user/project/releases/release_evidence/) ties evidence to a snapshot. The [OSCAL assessment results model](https://pages.nist.gov/OSCAL/learn/concepts/layer/assessment/assessment-results/) links results to findings and exceptions. These references inform the handoff. The existing VibeOne file format stays intact.

Add an optional final check to the trusted external `verify` command. Require `--require-complete`, an independently approved `--record-sha256` and `--expected-exclusions` together for this mode. A value of `none` requires all 16 checks to pass. Otherwise accept an exact, unordered comma-separated set of known check IDs. Reject unknown, empty, repeated and surplus IDs. Compare the latest outcome for each check. Keep the existing count-only progress review unchanged.

For sites using detached signatures, verify the same bounded record bytes using [OpenSSH](https://man.openbsd.org/ssh-keygen) and the `vibeone-acceptance` namespace. Require `--record-signature`, `--record-signer` and `--record-allowed-signers` as a complete group. Allow `--record-revoked-keys` with the group. Reuse the trusted local verifier and external file controls. The separate `vibeone-release` namespace only covers `SHA256SUMS`. Neither signature implies the other. An operator supplies approval, trust and revocation data through authorized channels. The application receives no private key and makes no signing decision.

The trusted tool can be delivered with the small set of source modules used by verification. Test it in an empty directory, with no npm dependencies, no Git repository and no network. Keep both issued images, the installer UI and record downloads unchanged. Check changed evidence with identical counts, substituted exclusions, stale records, wrong signers, namespace confusion, revocation and incomplete flags. Print only counters and verification status for acceptance. Require separate review of the underlying evidence, the latest authorized revision and actual deployment permission.

### Patch rehearsal

Keep the verified wide and narrow layouts, theme contrast, keyboard order, empty and error states and explicit practice label. Show 0.3.1 in the sample header and image tag. Keep the fictional digest, revision, example filenames and non-importable practice data. Verify the offline study at both breakpoints before aligning the package manifests. The installer continues to read its own release metadata.
