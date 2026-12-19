# VibeOne · private pilot

[简体中文](README.zh-CN.md)

Confirm the sender, expected Git revision and the digest of `SHA256SUMS` through a trusted channel before opening files. From the handoff directory check the copy with `sha256sum -c SHA256SUMS` on Linux or `shasum -a 256 -c SHA256SUMS` on macOS. Stop on any discrepancy. These hashes have no digital signature.

## Explore offline

Open `preview.html` in a desktop browser. The interactions use sample data. Changes in the prototype do not create work in an instance. See `contracts/` for OpenAPI and JSON Schemas. `manifest.json` identifies the revision and optional image. `sbom/` contains six lockfile-based CycloneDX dependency inventories before build, including optional platforms. Review third-party usage and inspect the built image separately before distributing it.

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

Compare the printed ID and platform with `manifest.json` before continuing in the same shell.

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
