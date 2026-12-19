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
cid=$(docker run --detach --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --user "$(id -u):$(id -g)" --publish 127.0.0.1::4318 --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --mount "type=bind,src=$work/instance/project.json,dst=/run/vibeone/project.json,readonly" \
  --mount "type=bind,src=$work/instance/secrets,dst=/run/vibeone/secrets,readonly" \
  --mount "type=bind,src=$work/instance/data,dst=/var/lib/vibeone" \
  "$(cat "$work/image")")
address=$(docker port "$cid" 4318/tcp)
curl --fail --silent --show-error --retry 10 --retry-connrefused --retry-delay 1 "http://$address/healthz" | grep -q '"ok"'
curl --fail --silent --show-error -H 'Host: 127.0.0.1:4318' "http://$address/" | grep -q 'VibeOne'
docker exec "$cid" node -e "
  const fs = require('node:fs')
  for (const sdk of ['@openai/codex-sdk','@anthropic-ai/claude-agent-sdk']) {
    if (fs.existsSync('node_modules/'+sdk)) process.exit(1)
  }
  const key = fs.readFileSync('/run/vibeone/secrets/VIBEONE_OWNER_KEY','utf8').trim()
  fetch('http://127.0.0.1:4318/api/projects/SMOKE/workspace',{headers:{authorization:'Bearer '+key}})
    .then(r=>r.json()).then(ws=>{if(ws.project?.id!=='SMOKE')process.exit(1)})
"
echo 'Container health, assets, identity and SDK isolation passed'
