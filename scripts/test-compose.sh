#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(id -u) = 0 ]]; then
  echo 'Use a non-root account with access to a local Linux container engine.' >&2
  exit 1
fi

tag="vibeone-test-$(node -p 'crypto.randomUUID()')"
export VIBEONE_IMAGE="$tag:local"
export VIBEONE_UID VIBEONE_GID VIBEONE_HOST_PORT
VIBEONE_UID=$(id -u)
VIBEONE_GID=$(id -g)
VIBEONE_HOST_PORT=$(node -e "
  const s = require('node:net').createServer()
  s.listen(0,'127.0.0.1',()=>{ console.log(s.address().port); s.close() })
")
export VIBEONE_ORIGIN="http://127.0.0.1:$VIBEONE_HOST_PORT"
work=$(mktemp -d)
export VIBEONE_INSTANCE="$work/instance"
stack() {
  docker compose --env-file /dev/null --project-name "$tag" --file compose.yaml "$@"
}
cleanup() {
  stack down --timeout 30 >/dev/null || true
  docker image rm "$VIBEONE_IMAGE" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

node --experimental-strip-types scripts/instance.ts init --dir "$VIBEONE_INSTANCE" --project CHECK >/dev/null
stack build
stack up --detach --wait --wait-timeout 60 --no-build --pull never
first=$(stack ps -q workspace)
test -n "$first"

verify() {
  node --input-type=module - "$1" <<'NODE'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const api = process.env.VIBEONE_ORIGIN+'/api/projects/CHECK'
const key = readFileSync(process.env.VIBEONE_INSTANCE+'/secrets/VIBEONE_OWNER_KEY','utf8').trim()
const headers = {authorization:'Bearer '+key}
if (process.argv[2] === 'write') {
  const created = await fetch(api+'/commands',{
    method:'POST',headers:{...headers,'content-type':'application/json','idempotency-key':crypto.randomUUID()},
    body:JSON.stringify({type:'requirement.create',items:[],value:{
      title:'Compose restart',description:'Verify persistent state',owner:'owner',priority:1,criteria:['Original record exists']
    }})
  })
  assert.equal(created.status,200)
  assert.equal((await created.json()).id,'CHECK-1')
}
const response=await fetch(api+'/requirements/CHECK-1',{headers})
assert.equal(response.status,200)
assert.equal((await response.json()).item.title,'Compose restart')
NODE
}
verify write
stack up --force-recreate --detach --wait --wait-timeout 60 --no-build --pull never
test "$first" != "$(stack ps -q workspace)"
verify read
echo 'Compose replacement preserved project access and the original requirement.'
