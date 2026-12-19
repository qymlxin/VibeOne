#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
work=$(mktemp -d)
cid=
cleanup() {
  if [[ -n "$cid" ]]; then docker rm --force "$cid" >/dev/null; fi
  rm -rf "$work"
}
trap cleanup EXIT
node --experimental-strip-types scripts/instance.ts init --dir "$work/instance" --project SMOKE >/dev/null
VIBEONE_INSTANCE="$work/instance" docker compose config --quiet
docker build --target service --iidfile "$work/image" .
docker run --rm --network none --read-only --security-opt=no-new-privileges --cap-drop ALL \
  "$(cat "$work/image")" sh -eu -c '
    test "$(id -u):$(id -g)" = 1000:1000
    test ! -e /usr/local/lib/node_modules
    for tool in npm npx yarn yarnpkg pnpm corepack; do
      if command -v "$tool" >/dev/null; then echo "Unexpected package manager $tool" >&2; exit 1; fi
    done
    node -e "require(\"node:sqlite\")"
  '
cid=$(docker run --detach --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --user "$(id -u):$(id -g)" --publish 127.0.0.1::4318 --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --mount "type=bind,src=$work/instance/project.json,dst=/run/vibeone/project.json,readonly" \
  --mount "type=bind,src=$work/instance/secrets,dst=/run/vibeone/secrets,readonly" \
  --mount "type=bind,src=$work/instance/data,dst=/var/lib/vibeone" \
  "$(cat "$work/image")")
address=$(docker port "$cid" 4318/tcp)
# A published port can reset connections while Node loads the application.
for ((i=0; i<30; i++)); do
  state=$(docker inspect -f '{{.State.Status}}/{{.State.Health.Status}}' "$cid")
  case "$state" in
    running/healthy) break ;;
    running/starting) sleep 1 ;;
    *) break ;;
  esac
done
if [[ "$state" != running/healthy ]]; then
  echo "Service failed health check ($state)" >&2
  docker logs --tail 30 "$cid" >&2
  exit 1
fi
curl --noproxy '*' --fail --silent --show-error "http://$address/healthz" | grep -q '"ok"'
curl --noproxy '*' --fail --silent --show-error -H 'Host: 127.0.0.1:4318' "http://$address/" | grep -q 'VibeOne'
docker exec "$cid" node -e "
  const fs = require('node:fs')
  const fromServer = require('node:module').createRequire(process.cwd()+'/apps/server/main.ts')
  fromServer.resolve('standardwebhooks')
  for (const sdk of ['@openai/codex-sdk','@anthropic-ai/claude-agent-sdk']) {
    try { fromServer.resolve(sdk) } catch (e) { if (e.code === 'MODULE_NOT_FOUND') continue }
    process.exit(1)
  }
  const key = fs.readFileSync('/run/vibeone/secrets/VIBEONE_OWNER_KEY','utf8').trim()
  fetch('http://127.0.0.1:4318/api/projects/SMOKE/workspace',{headers:{authorization:'Bearer '+key}})
    .then(r=>r.json()).then(ws=>{if(ws.project?.id!=='SMOKE')process.exit(1)})
"
echo 'Container health, assets, identity and SDK isolation passed'
bash scripts/test-management.sh "$(cat "$work/image")"
