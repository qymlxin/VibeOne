# VibeOne · private delivery

[简体中文](README.zh-CN.md)

Confirm the sender, expected Git revision and the digest of `SHA256SUMS` through a trusted channel before opening files. From the handoff directory check the copy with `sha256sum -c SHA256SUMS` on Linux or `shasum -a 256 -c SHA256SUMS` on macOS. Stop on any discrepancy. No signature is included in this directory. If the agreement requires a detached OpenSSH signature, verify it using the independent trust policy and trusted verifier described in the release guide before opening the package.

After verification, see `VibeOne/docs/guides/release-0.3.md` inside the source archive for the supported deployment model, changed upgrade checks and open site work.

Keep [the acceptance record](ACCEPTANCE.md) outside the verified directory when filling it in. Review the required channels, providers and deployment targets with the customer.

## Explore offline

Open `preview.html` in a desktop browser. The interactions use sample data. Changes in the prototype do not create work in an instance. See `contracts/` for OpenAPI and JSON Schemas. `manifest.json` identifies the revision and optional image. `sbom/` contains six lockfile-based CycloneDX dependency inventories before build, including optional platforms. Review third-party usage and inspect the built image separately before distributing it.

The standalone pages carry notices in the `third-party-notices` JSON element. The installed web service exposes `/THIRD_PARTY_NOTICES.json`. A v3 image delivery also contains `sbom/service.cdx.json` for the saved service archive. Confirm the required scope against the agreement and use the trusted verifier described in `docs/guides/pilot.md` in the source tree.

Open the verified `install.html` without a network connection to prepare Docker Compose or Kubernetes / Helm settings. The page asks for object names only. Keep credentials, configuration files and downloads outside this package. Verify the image and the rendered configuration on the target host before deployment. The Helm chart is in `VibeOne/deploy/helm/vibeone` inside the source archive. Follow `VibeOne/docs/guides/installer.md` to prepare the mounts and review the rendered configuration.

For a Linux host without a container runtime, select **Linux 主机**. Review systemd or PM2 for the web service and, if needed, the matching NGINX or Traefik profile for a dedicated site. Follow `VibeOne/docs/guides/host-install.md` and `VibeOne/docs/guides/host-proxy.md` in the extracted source. Build for the target host and supply your own TLS setup.

## Customer review

Select **现场验收** on the verified `install.html`. Use a separate environment code for each installation and the independently verified SHA-256 digest of `SHA256SUMS`. Download the full record outside this package before closing. Keep only aliases and internal evidence references. The list of open items cannot resume a review. Follow `VibeOne/docs/guides/offline-acceptance.md` for independent verification. Review all exclusions and sign off separately.

## Run from source

In a clean parent directory with no existing `VibeOne` folder use Node.js 22.18 or later, npm 10 and registry access or a populated cache. The private archive includes the web service, runner sources, testing and installation guides. It omits old desktop documents and personal tools.

```sh
mkdir ../vibeone-source && tar -xzf VibeOne.tar.gz -C ../vibeone-source
cd ../vibeone-source/VibeOne
npm ci
npm run demo
```

Open [the demo](http://127.0.0.1:4317/). Keep it private and free of sensitive information. Use `docs/guides/install.md` in the extracted tree for real company projects, separate users and the setup template. Each company needs a separate instance and secrets. Keep coding and deployment credentials off the service host.

## Optional offline service image

Use this path only with `service.tar`, on a matching Linux Docker engine with Compose v2 or later. Use a fresh non-root shell in the handoff directory, no pre-set VIBEONE variables, a free port 4318 and an unused project name `vibeone-shop`. Confirm that the tag in `manifest.json` is unused locally before loading. No host Node.js or model credentials are needed. The following commands initialize one private owner. Use a dedicated terminal, as it will exit on errors.

```sh
set -eu
umask 077
export VIBEONE_IMAGE='vibeone:replace-with-manifest-tag'
export VIBEONE_UID="$(id -u)" VIBEONE_GID="$(id -g)"
test "$VIBEONE_UID" != 0
mkdir ../vibeone-shop
export VIBEONE_INSTANCE="$(cd ../vibeone-shop && pwd -P)/company"
docker image load --input service.tar
docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$VIBEONE_IMAGE"
```

Verify the platform and image before continuing in the same shell. The classic Docker store may display a configuration digest while containerd displays an index or manifest digest. Stop on any unexplained difference. Use the separately trusted checker and `docs/guides/image-verification.md` to compare all layers and IDs in the selected image chain. Never accept a tag alone.

```sh
docker run --rm --pull never --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --user "$VIBEONE_UID:$VIBEONE_GID" \
  --mount "type=bind,src=$(dirname "$VIBEONE_INSTANCE"),dst=/install" \
  "$VIBEONE_IMAGE" node --experimental-strip-types scripts/instance.ts init \
  --project SHOP --dir /install/company
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml \
  up --detach --wait --no-build --pull never
curl --noproxy '*' -fsS http://127.0.0.1:4318/readyz
```

Open [the private workspace](http://127.0.0.1:4318/) as `owner` using the local file `../vibeone-shop/company/secrets/VIBEONE_OWNER_KEY`. Keep this directory private and backed up. Record the four exported variables above for future sessions. To stop, run the command below with those variables set. To restart, repeat only the Compose `up` and readiness commands. Never reinitialize an existing data directory.

```sh
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml down
```

### Manage the installed instance

Run `bash manage.sh` in this directory with the verified local `VIBEONE_IMAGE` and the existing `VIBEONE_INSTANCE`. Use a new restricted transfer directory separate from the instance. Inside the helper the instance is `/company` and transfer files are under `/transfer`. Put the reviewed `SHOP.connections.json` downloaded from 接入配置 there. Keep production secrets separate. The helper runs under your non-root UID with no network by default. The web container cannot invoke this script.

```sh
umask 077
mkdir ../vibeone-transfer
export VIBEONE_TRANSFER="$(cd ../vibeone-transfer && pwd -P)"
bash manage.sh instance check
bash manage.sh connections inventory --project SHOP
bash manage.sh connections plan --from /transfer/SHOP.connections.json
```

Follow the extracted `docs/guides/connections.md` for the exact required credentials. Resolve any issues, back up the instance and pause incoming work. Stop the service before applying a change. Review again and use its full approval value. Recreate the container so it sees replaced files. Verify logins, integrations and readiness before reopening traffic.

```sh
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml down
bash manage.sh connections plan --from /transfer/SHOP.connections.json
bash manage.sh connections apply --from /transfer/SHOP.connections.json --confirm REVIEWED_DIGEST
bash manage.sh instance check
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml up --force-recreate --detach --wait --no-build --pull never
```

For the installed project and identity commands, replace `npm run projects --` or `npm run identity --` with `bash manage.sh projects` or `bash manage.sh identity`. Omit `--dir`. The connection, project and identity plans read transfer files through a read-only mount. For online discovery use only `bash manage.sh --online identity check` with a reviewed issuer. For audit collection use `bash manage.sh --online audit collect` with a dedicated transfer directory. Keep unrelated secrets out of the transfer directory. See the extracted installation, operations and audit guides.

For database operations use a separate private, writable transfer directory with free space for the backup, rehearsal and migration. Independently verify backup identity and keys. `snapshot backup` selects the installed database, while `verify`, `drill` and `restore` use only the transfer directory. Set `VIBEONE_TRANSFER` separately for signing and verification so the signing key never accompanies the delivered backup. Keep the captured hash outside the backup directory. Replace filenames and `SAVED_HASH` before use.

```sh
bash manage.sh snapshot backup --to /transfer/first --sign-key /transfer/sign.pem
bash manage.sh snapshot verify --from /transfer/first --verify-key /transfer/verify.pem --sha256 SAVED_HASH
bash manage.sh snapshot drill --from /transfer/first --verify-key /transfer/verify.pem --sha256 SAVED_HASH
```

## Offline support report

Collect only as an authorized operator. Use a stable running or stopped instance and a new private `VIBEONE_TRANSFER` directory separate from the instance. The collector reads the entire company mount read-only. It can diagnose missing components inside an existing root. It needs no network. Files must be directly under `/transfer`. Keep the output internal and save the printed `sha256` separately.

```sh
bash manage.sh support collect --to /transfer/case-1.json
```

For verification, set `EXPECTED_SHA256` to that original value from a trusted channel. Only the transfer directory is mounted and it is read-only. The report must be private (`0600`). An unavailable measurement is unknown. Read `docs/guides/support.md` in the extracted source before sharing even selected counts. Verification alone cannot establish the author.

```sh
bash manage.sh support verify --from /transfer/case-1.json --sha256 "$EXPECTED_SHA256"
```
