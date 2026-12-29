# VibeOne 0.3.1 · Offline verification supplement

[简体中文](README.zh-CN.md)

This is a separate tool for the Linux AMD64 and ARM64 private installation kits. Treat the 0.3.0 images as superseded. The supplement contains verification code and a lab report. It contains no customer approval, signing key, service image or JavaScript runtime. The release and supplement are unsigned. Do not start an installation until the required approvals are in place.

## 1. Establish trust before opening files

Confirm the distributor and the complete supplement digest through an authenticated channel independent of the download. Verify the supplement archive before unpacking it. In the extracted supplement root use `sha256sum -c SHA256SUMS` on Linux or `shasum -a 256 -c SHA256SUMS` on macOS. Stop if a file is missing or differs. Never run an unverified checker. Use this root as the working directory for the examples below.

Obtain the approved release revision and the two digests for the target architecture in the same way. Compare them to `docs/guides/release-0.3-verification.md`. The comparison table is a lab record. The recipient still needs independent values from their release authority. If the local signature policy requires a signed release, request it and use the signer checks described below.

## 2. Receive a compressed installation kit

Use a private POSIX host with Python 3.9 or newer, a non-root account, a dedicated Bash terminal and room for the extracted kit. Set `ARCHIVE` to the absolute path to the unopened `.tar.gz`. Set `RECEIVING_DIR` to an existing, private local directory outside both packages. The other four variables come from the independent record. Use plain lowercase hexadecimal strings without prefixes. Leave the archive unchanged throughout the check.

```bash
set -euo pipefail
umask 077
: "${ARCHIVE:?path to the installation tar.gz}"
: "${RECEIVING_DIR:?existing private directory}"
: "${FULL_COMMIT:?40-character release revision}"
: "${PLATFORM:?linux/amd64 or linux/arm64}"
: "${DOWNLOAD_DIGEST:?SHA-256 of the compressed kit}"
: "${LIST_DIGEST:?SHA-256 of SHA256SUMS}"
receipt=$(python3 -I scripts/receive_release.py \
  --archive "$ARCHIVE" --parent "$RECEIVING_DIR" \
  --revision "$FULL_COMMIT" --platform "$PLATFORM" \
  --download-sha256 "$DOWNLOAD_DIGEST" --sha256 "$LIST_DIGEST")
printf '%s\n' "$receipt"
new_dir=$(printf '%s\n' "$receipt" | python3 -I -c \
  'import json,sys; print(json.load(sys.stdin)["directory"])')
KIT="$RECEIVING_DIR/$new_dir"
test -d "$KIT"
```

Require a zero exit status, 22 checked files and the approved image, revision and platform. A successful run creates a new `vibeone-*` directory and leaves all other directories alone. The receiver checks transport and file hashes, the compressed kit layout and the image chain. It never executes the contents, invokes Docker or makes network requests. Keep only successfully verified output. A forced interruption can leave a partial private directory. Quarantine it and retry into a new directory.

The receiver supports the v3 release layout in a single gzip-compressed USTAR archive, up to 1 GiB compressed and 3 GiB of regular file contents. It refuses links, duplicate entries, unknown paths and additional metadata records. It does not import Docker images or unpack the inner source archive. `signature: not-checked` must never be interpreted as verification of the issuer.

## 3. Review the package, then the loaded image

Use a trusted Node.js 22.18+ verification host for the release structure, service inventory and acceptance checks. No npm install is needed. Keep the site installer offline if it has no Node runtime. Transfer the unchanged private directory and verify it on the trusted host. Keep the same approved values and update `KIT` to the local absolute path.

```bash
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom
```

For a required OpenSSH signature over `SHA256SUMS`, add the distributor’s `--signature FILE --signer ID --allowed-signers FILE` and the policy’s `--revoked-keys FILE` when applicable. Use independent trust files and the `vibeone-release` namespace. Confirm the success message and exit status. A digest check alone does not verify a signature.

Before running the service, follow `docs/guides/image-verification.md`. Set `CHECKER` to the absolute path of `scripts/verify_release_image.py` in this trusted supplement, `APPROVED_COMMIT` to `FULL_COMMIT` and `INDEPENDENT_DIGEST` to `LIST_DIGEST`. Verify the image on the same Docker engine that will run it. Then follow the verified kit README. Skip the load step if already completed. Keep package directories read-only.

## 4. Check the actual handoff

The verified `install.html` has 16 acceptance checks. Keep the downloaded full record in private storage outside the packages. On the trusted verifier, set `RECORD`, `SITE`, `RECORD_DIGEST` and `AGREED_EXCLUSIONS` from the authorized review. `none` requires all 16 checks to pass. Otherwise list the exact agreed IDs separated by commas. The digest is for the entire unedited JSON, including its line endings.

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom \
  --acceptance "$RECORD" --environment "$SITE" --require-complete \
  --record-sha256 "$RECORD_DIGEST" --expected-exclusions "$AGREED_EXCLUSIONS"
```

Where the customer requires an independent reviewer signature, add `--record-signature FILE --record-signer ID --record-allowed-signers FILE` and the applicable `--record-revoked-keys FILE`. Use the `vibeone-acceptance` namespace. Keep required distributor checks on the same command. Check both results separately. See `VibeOne/docs/guides/offline-acceptance.md` in the verified source archive for the approval process. The supplement provides no automatic production approval.
