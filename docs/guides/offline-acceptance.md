# Record a private installation review

[简体中文](offline-acceptance.zh-CN.md) · [Packaging](pilot.md) · [Paper checklist](../../deploy/pilot/ACCEPTANCE.md) · [Design](../design/delivery/offline-acceptance.md)

## Start with the approved package

Confirm the distributor, full commit and SHA-256 digest of the exact `SHA256SUMS` file using an independent trusted channel. Verify the unpacked directory and any required detached signature before opening HTML. For a tar archive, check its transport digest separately. Each build and CPU architecture can have a different list fingerprint even at the same commit.

1. Open the verified `install.html#acceptance` offline, or choose **现场验收** in the installer. Expand the build details and compare the commit, architecture and image ID with the approved manifest. The standalone page cannot read the directory or certify the digest you type. The practice in `preview.html` uses fictitious data and an incompatible format.

2. Enter the exact environment code and 64 lowercase hexadecimal digits for the list. Codes for environments, reviewers, evidence and owners use 1 to 48 ASCII letters, digits, dots, underscores or hyphens, starting with a letter or digit. Use identifiers that refer to approved private records. Never paste a password, a log, personal details or a model transcript.

3. Work through all 16 checks. Select a result, reviewer and evidence reference. A blocker also needs a reason, owner and UTC due date. State the reason for an agreed exclusion or for reopening a check. Enter a single line of at most 180 characters for each note. The latest recorded event for a check determines its state. Reopening preserves the earlier evidence. Timestamps use the operator device's clock.

4. Save **下载完整记录** to a private directory outside the package before refreshing or closing. Confirm the download exists. The page does not autosave. Use **续填记录** in the same environment to select the unedited JSON, up to 1 MiB and 256 events. Review before replacing current work. Keep older copies separately and coordinate one editor at a time. At the limit, archive the history and start a new reviewed record. **导出未结清单** includes pending or blocked checks, owner aliases and dates where applicable. It omits notes, reviewers and evidence. It cannot resume work.

## Recheck the actual record

Use a separate trusted checkout of this verifier and Node.js 22.18 or later. Set `KIT`, `FULL_COMMIT`, `LIST_DIGEST` and `RECORD` from your authorized handoff. Choose the actual environment instead of `SHOP-PRE`. This example requires a scanned AMD64 image. Use `linux/arm64` for ARM64. Omit both image flags for a source-only package. Keep the agreed [signature options](pilot.md) when applicable.

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform linux/amd64 --image-sbom \
  --acceptance "$RECORD" --environment SHOP-PRE --require-complete
```

The command verifies the package first. It rejects mismatched installer metadata, other environments, unsupported older pages, symlinks and modified JSON layouts. The result includes counts, never evidence content. Omit `--require-complete` for an interim check. With that flag any pending or blocked item fails. Review every exclusion separately. A record is editable and unsigned. Corroborate the evidence, retain the final copy in the customer's access-controlled records and obtain explicit authorization before release.

## Match the approved copy and scope

Use the independently trusted verification supplement or a checkout containing these flags. The original 0.3.0 installer produces compatible JSON. Its bundled CLI predates this extra check. Preserve the downloaded bytes and keep all records and approval material outside the package. Have the customer review the original evidence and agree on the latest full record digest and exact exclusions using a separate trusted channel.

`RECORD_DIGEST` is the approved lowercase SHA-256 of the complete record. `LIST_DIGEST` identifies `SHA256SUMS`. Both are independent inputs. Computing `RECORD_DIGEST` from the file under review at verification time defeats the comparison. A reviewer can obtain the proposed digest with `shasum -a 256 "$RECORD"` before approving it. Specify the intended release platform and environment explicitly.

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom \
  --acceptance "$RECORD" --environment "$SITE" --require-complete \
  --record-sha256 "$RECORD_DIGEST" --expected-exclusions none
```

`none` requires all 16 checks to pass. If the contract excludes exactly the separate intake draft service and coding, replace `none` with `drafts,coding`. Use only the agreed IDs, comma-separated without spaces. The order is immaterial. Empty values, duplicates, extra or missing IDs, later edits, pending and blocked items all stop verification. An amended agreement or reopened check requires fresh evidence and approval.

`origin` · `signature` · `components` · `instance` · `identity` · `intake` · `drafts` · `delivery` · `rehearsal` · `coding` · `engineering` · `operations` · `incidents` · `continuity` · `upgrade` · `accountability`

## Verify a detached customer signature

If the site requires a customer signature, use a separate reviewer authority and approved signing host. Keep the private key off the application and verification hosts. Review the complete record and its references, confirm the digest and use a new output file. Only an authorized reviewer signs. This example uses the [OpenSSH signing interface](https://man.openbsd.org/ssh-keygen).

```sh
(
  set -euC
  umask 077
  /usr/bin/ssh-keygen -Y sign -n vibeone-acceptance -f "$REVIEW_KEY" \
    < "$RECORD" > "$RECORD_SIGNATURE"
)
```

On the verifying host, obtain the approved identity, allowed signers and any revocations from the customer trust administrator. An example allowed signers line is `reviewer@example.org namespaces="vibeone-acceptance" ssh-ed25519 PUBLIC_KEY_BASE64`. Use the approved identity and public key. Use ordinary, unlinked external files. Keep the trust policy under separate control from the signer and the signed record.

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom \
  --acceptance "$RECORD" --environment "$SITE" --require-complete \
  --record-sha256 "$RECORD_DIGEST" --expected-exclusions "$AGREED_EXCLUSIONS" \
  --record-signature "$RECORD_SIGNATURE" --record-signer "$REVIEWER" \
  --record-allowed-signers "$REVIEW_TRUST" --record-revoked-keys "$REVIEW_REVOCATIONS"
```

Use `none` for `AGREED_EXCLUSIONS` when all checks are required. If the site has no revocation file, omit the entire `--record-revoked-keys` pair. Otherwise provide the current OpenSSH revocation list or a file of revoked public keys. Require exit status zero and `Verified OpenSSH acceptance signature`. A package signature needs its own `--signature`, `--signer`, `--allowed-signers` and applicable `--revoked-keys` flags for `vibeone-release` in the same command. Check the two results separately. A verified record does not prove that a reviewer viewed the referenced evidence, that the approval is the latest, or that production access is authorized.
