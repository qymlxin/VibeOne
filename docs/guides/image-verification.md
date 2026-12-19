# Verify the loaded service image

[简体中文](image-verification.zh-CN.md)

Use this extra check for a VibeOne private delivery containing `service.tar`. Use `scripts/verify_release_image.py` from an independently trusted 0.3.1 checkout or verification supplement. The check also supports historical inspection of the original 0.2.0 ARM64 pilot and both 0.3.0 archives. An inventory match does not override a distribution hold.

## Before the import

1. Have the distributor and recipient agree on the package, full Git commit, SHA-256 of the compressed download, SHA-256 of its `SHA256SUMS` file, intended platform and the checker revision or digest over an authenticated, independent channel. The two file digests have different purposes. A checksum beside an archive only detects changes relative to that file.

2. Verify the download, unpack it into a fresh private directory and complete the entire package check using trusted tooling. Follow any required signature policy. See `docs/guides/pilot.md` in the trusted checkout. Keep the package read-only and inaccessible to other writers. Do not put verification results inside it.

3. Use a dedicated Bash terminal with POSIX Python 3.9 or newer and an approved local Docker engine. Confirm its endpoint and target platform. Reserve the tag exclusively for this installation. Set the following variables to the independent values and absolute paths before running the examples.

```bash
set -euo pipefail
umask 077
: "${KIT:?unpacked package directory}"
: "${CHECKER:?absolute path to verified verify_release_image.py}"
: "${APPROVED_COMMIT:?approved 40-character revision}"
: "${INDEPENDENT_DIGEST:?approved SHA-256 of SHA256SUMS}"
: "${PLATFORM:?linux/amd64 or linux/arm64}"
verify_service_image() {
  python3 -I "$CHECKER" --dir "$KIT" --revision "$APPROVED_COMMIT" \
    --sha256 "$INDEPENDENT_DIGEST" --platform "$PLATFORM" "$@"
}
archive_result=$(verify_service_image)
printf '%s\n' "$archive_result"
VIBEONE_IMAGE=$(printf '%s\n' "$archive_result" | python3 -I -c \
  'import json,sys; print(json.load(sys.stdin)["tag"])')
export VIBEONE_IMAGE
```

Expect `scope` to be `archive`. Check `tag`, `platform` and `revision` against the approved build. The command opens only `SHA256SUMS`, `manifest.json` and `service.tar`. It reads the tar in place and checks the selected OCI image, its Docker save metadata and each ordered filesystem layer. It does not check the rest of the delivery, authenticate a signer, invoke Docker or access the network.

## Load once and verify before running

On an empty approved target, load the archive once. If the tag already exists, stop and check ownership. To inspect a previously approved import, leave it in place and skip this block.

```bash
existing=$(docker image ls --quiet --no-trunc "$VIBEONE_IMAGE")
test -z "$existing" || { printf '%s\n' 'Tag already exists' >&2; exit 1; }
docker image load --input "$KIT/service.tar"
```

Run this check on the engine used for installation. Pipe the complete inspection directly into the checker. It may contain private configuration. Only retain the reduced output.

```bash
docker image inspect "$VIBEONE_IMAGE" | verify_service_image --inspect-stdin
```

Require exit status zero and `scope` equal to `archive-and-inspection`. Record the revision, platform, tag, `releaseId`, `loadedId`, `chain`, number of layers, engine version, checker digest and time. Repeat before use if the tag, context or storage could have changed. Continue with the verified installation instructions after the load step. Preserve the instance variables, permissions and backup checks.

## Interpret an ID difference

A single Open Container Initiative (OCI) image can have a platform index, an image manifest and a configuration document. Each document has its own digest. The classic Docker 26 store returned the configuration ID in our lab. Docker 29 with the containerd store returned the index for 0.2.0 and the manifest for 0.3.0. Both IDs must belong to the same selected chain. The exact tag, platform, version, Git revision, user `1000:1000` and complete ordered list of uncompressed layer digests must also agree.

A nonzero exit, a different platform, an unverified chain, an unexpected signer or an ambiguous inspection blocks startup. Keep the existing service unchanged. Ask the distributor to review the reduced failure category and approved digests. Never change the release metadata or accept a tag alone to resolve a difference.

This checker targets the VibeOne Docker archive profile, with one runnable Linux AMD64 or ARM64 image, SHA-256 descriptors, plain or gzip layers, at most 2 GiB for `service.tar`, 4 GiB for expanded layers and 4 MiB per metadata document. It cannot vouch for attestations, scans, host integrity, the Docker daemon, or changes made after inspection.
