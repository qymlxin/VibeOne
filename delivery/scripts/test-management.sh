#!/usr/bin/env bash
# Isolated end-to-end acceptance using only a preloaded service image and Docker.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ $# = 1 && "$1" =~ ^[A-Za-z0-9][a-zA-Z0-9:@._/-]*$ && $(id -u) != 0 ]] || {
  echo "Use a non-root Docker account and one local service tag." >&2
  exit 1
}
export VIBEONE_IMAGE="$1"
docker image inspect "$1" >/dev/null
work=$(mktemp -d)
export VIBEONE_INSTANCE="$work/company" VIBEONE_TRANSFER="$work/transfer"
mkdir "$VIBEONE_TRANSFER"
cid=
restricted=(--pull never --read-only --network none --cap-drop ALL --security-opt no-new-privileges --user "$(id -u):$(id -g)")
isolated() {
  docker run --rm "${restricted[@]}" --mount "type=bind,src=$work,dst=/lab" "$VIBEONE_IMAGE" node --disable-warning=ExperimentalWarning --experimental-strip-types "$@"
}
finish_lab() {
  if [[ -n "$cid" ]]; then docker rm --force "$cid" >/dev/null; fi
  isolated -e "for(const f of ['company','transfer'])require('node:fs').rmSync('/lab/'+f,{recursive:true,force:true})"
  rmdir "$work"
}
trap finish_lab EXIT
manage() { bash deploy/pilot/manage.sh "$@"; }
digest() {
  local value
  value="$(sed -n 's/^[[:space:]]*"approval": "\([a-f0-9]*\)"[,]*$/\1/p')"
  [[ "$value" =~ ^[0-9a-f]{64}$ ]] || return 1
  printf '%s' "$value"
}
isolated scripts/instance.ts init --project SHOP --dir /lab/company >/dev/null
manage instance check >/dev/null
isolated -e "
 const fs=require('node:fs')
 const {generateKeyPairSync}=require('node:crypto')
 const pair=generateKeyPairSync('ed25519')
 const write=(name,value)=>fs.writeFileSync('/lab/transfer/'+name,value,{flag:'wx',mode:0o600})
 write('sign.pem',pair.privateKey.export({type:'pkcs8',format:'pem'}))
 write('verify.pem',pair.publicKey.export({type:'spki',format:'pem'}))
 write('client',crypto.randomBytes(32).toString('hex'))
 write('subjects','owner='+crypto.randomUUID())
 for(const sdk of ['@openai/codex-sdk','@anthropic-ai/claude-agent-sdk']){
   try{require.resolve(sdk)}catch(e){if(e.code==='MODULE_NOT_FOUND')continue}
   throw Error('Unexpected SDK in service')
 }
 for(const dir of ['apps/runner','apps/deployer'])if(fs.existsSync(dir+'/main.ts'))throw Error('Unexpected privileged process')
"
cat > "$VIBEONE_TRANSFER/team.json" <<'JSON'
{"format":"io.vibeone.project.v1","reuse":["owner"],"template":{"format":"io.vibeone.setup.v1","project":"TEAM","name":"Team","members":[{"id":"owner","name":"Owner","role":"admin"}],"separateReviews":false,"requirePrototype":true,"services":{"intake":false,"runner":false,"alerts":false,"metrics":false}}}
JSON
cat > "$VIBEONE_TRANSFER/identity.json" <<'JSON'
{"format":1,"action":"connect","project":"SHOP","name":"Lab","origin":"https://work.example","issuer":"https://identity.example","clientId":"test","method":"client_secret_basic","accounts":["owner"]}
JSON
cat > "$VIBEONE_TRANSFER/agent.json" <<'JSON'
{"format":"io.vibeone.connections.v1","project":"SHOP","revision":"new","changes":[{"kind":"audit","key":"audit","action":"add","values":{}}]}
JSON
plan="$(manage identity plan --from /transfer/identity.json --client-secret /transfer/client --subjects /transfer/subjects | digest)"
[[ -n "$plan" ]]
project="$(manage projects plan --from /transfer/team.json | digest)"
manage projects add --from /transfer/team.json --confirm "$project" >/dev/null
manage connections inventory --project TEAM >/dev/null
echo "PASS offline project, credential, membership, identity plan and isolation checks"
start_lab() {
  cid="$(docker run --detach "${restricted[@]}" \
    --mount "type=bind,src=$VIBEONE_INSTANCE/project.json,dst=/run/vibeone/project.json,readonly" \
    --mount "type=bind,src=$VIBEONE_INSTANCE/secrets,dst=/run/vibeone/secrets,readonly" \
    --mount "type=bind,src=$1,dst=/var/lib/vibeone" "$VIBEONE_IMAGE")"
}
read_workspace() {
  docker exec -i "$cid" node --input-type=module - "$1" <<'NODE'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
const host='http://127.0.0.1:4318'
for(let i=0;i<90;i++){
 if(await fetch(host+'/readyz').then(res=>res.ok).catch(()=>false))break
 await pause(400)
}
assert.equal((await fetch(host+'/')).status,200)
const token=k=>readFileSync('/run/vibeone/secrets/'+k,'utf8').trim()
const headers={authorization:'Bearer '+token('VIBEONE_OWNER_KEY')}
const base=host+'/api/projects/SHOP'
assert.equal((await fetch(host+'/api/projects/TEAM/workspace',{headers})).status,200)
if(process.argv[2]==='write'){
 const saved=await fetch(base+'/commands',{method:'POST',headers:{...headers,'content-type':'application/json','idempotency-key':crypto.randomUUID()},body:JSON.stringify({
   type:'requirement.create',items:[],value:{title:'Restore check',description:'Offline case',owner:'owner',priority:1,criteria:['Can reopen']}
 })})
 assert.equal(saved.status,200)
 assert.equal((await saved.json()).id,'SHOP-1')
}else{
 const cfg=JSON.parse(readFileSync('/run/vibeone/project.json','utf8'))
 const audit=token(cfg.projects.find(p=>p.id==='SHOP').auditKey)
 const events=await fetch(host+'/api/audit/SHOP',{headers:{authorization:'Bearer '+audit}})
 assert.equal(events.status,200)
 assert.equal((await events.json()).events.at(-1).type,'io.vibeone.instance.restored')
}
const row=await fetch(base+'/requirements/SHOP-1',{headers})
assert.equal(row.status,200)
assert.equal((await row.json()).item.title,'Restore check')
NODE
}
support_readback() {
  local file="$1" summary pin
  summary="$(manage support collect --to "/transfer/$file.json")"
  pin="$(printf '%s' "$summary" | sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p')"
  [[ "$pin" =~ ^[0-9a-f]{64}$ && "$summary" == *'"configuration":"ready","database":"ready"'* ]] || {
    echo "Diagnostics failed: $summary" >&2
    return 1
  }
  [[ "$summary" == "$(VIBEONE_INSTANCE= manage support verify --from "/transfer/$file.json" --sha256 "$pin")" ]]
  if grep -E '(/company|SHOP|TEAM|VIBEONE_OWNER_KEY|Restore check)' "$VIBEONE_TRANSFER/$file.json";then return 1;fi
  if manage support collect --to "/transfer/$file.json" >/dev/null 2>&1;then return 1;fi
  if manage support verify --from "/transfer/$file.json" --sha256 "$(printf '%064d' 0)" >/dev/null 2>&1;then return 1;fi
}
deny_support() {
  if manage "$@" >/dev/null 2>&1;then
    echo "Unexpected support action" >&2
    exit 1
  fi
}
deny_support --online support collect --to /transfer/online.json
deny_support support collect --dir /tmp --to /transfer/wrong.json
deny_support support collect --to /tmp/lost.json
deny_support support verify --from /transfer/../company/project.json
deny_support support collect --to /company/unsafe.json
mkdir "$work/incomplete"
incomplete="$(VIBEONE_INSTANCE="$work/incomplete" manage support collect --to /transfer/unconfigured.json)"
[[ "$incomplete" == *'"configuration":"missing","database":"missing"'* ]]
rmdir "$work/incomplete"
VIBEONE_TRANSFER="$VIBEONE_INSTANCE/data" deny_support support collect --to /transfer/overlap.json
start_lab "$VIBEONE_INSTANCE/data"
read_workspace write
support_readback active
grep -q '"mode": "wal"' "$VIBEONE_TRANSFER/active.json"
echo "PASS offline diagnostics with active WAL, separate verification, incomplete root and refusal checks"
before="$(manage connections plan --from /transfer/agent.json | digest)"
if manage connections apply --from /transfer/agent.json --confirm "$before" >"$VIBEONE_TRANSFER/lease" 2>&1;then exit 1;fi
grep -q 'Stop the active service' "$VIBEONE_TRANSFER/lease"
echo "PASS persisted write and live configuration exclusion"
manage snapshot backup --to /transfer/save --sign-key /transfer/sign.pem >/dev/null
manage snapshot verify --from /transfer/save --verify-key /transfer/verify.pem >/dev/null
manage snapshot drill --from /transfer/save --verify-key /transfer/verify.pem >/dev/null
manage snapshot restore --from /transfer/save --to /transfer/restore --verify-key /transfer/verify.pem >/dev/null
docker stop --time 35 "$cid" >/dev/null
docker rm "$cid" >/dev/null
cid=
support_readback stopped
echo "PASS stopped instance diagnostics"
reviewed="$(manage connections plan --from /transfer/agent.json | digest)"
manage connections apply --from /transfer/agent.json --confirm "$reviewed" >/dev/null
manage connections history | grep -q '"matchesCurrent": true'
start_lab "$VIBEONE_TRANSFER/restore"
read_workspace read
echo "PASS signed live backup, drill, restore, connector activation and authenticated read after replacement"
