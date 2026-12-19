#!/usr/bin/env bash
# Exercise the fixed, read-only PostgreSQL probe against an ephemeral TLS database.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if [[ -x /opt/homebrew/opt/postgresql@16/bin/pg_ctl ]]; then
  export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"
fi
for binary in openssl initdb pg_ctl node; do command -v "$binary" >/dev/null; done
scratch=$(mktemp -d /tmp/vibeone-postgres.XXXXXXXX)
cluster="$scratch/cluster"
cleanup() {
  if [[ -f "$cluster/postmaster.pid" ]]; then
    pg_ctl -D "$cluster" -m fast -w stop >/dev/null || return 1
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
openssl rand -hex 24 > "$scratch/password"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$scratch/key" -out "$scratch/cert" 2>/dev/null
initdb -D "$cluster" --username=probe --locale=C --encoding=UTF8 \
  --auth-host=scram-sha-256 --auth-local=trust --pwfile="$scratch/password" >/dev/null
port=$(node --input-type=module -e "import {createServer} from 'node:net'; const s=createServer(); s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
pg_ctl -D "$cluster" -l "$scratch/log" -w start \
  -o "-h 127.0.0.1 -p $port -k $scratch -c ssl=on -c ssl_cert_file=$scratch/cert -c ssl_key_file=$scratch/key" >/dev/null
NODE_EXTRA_CA_CERTS="$scratch/cert" TEST_PASSWORD_FILE="$scratch/password" TEST_PORT="$port" \
  node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {measure} from './apps/server/probes.ts'
import {readSecret} from './apps/server/config.ts'
const target={type:'postgres',host:'127.0.0.1',port:Number(process.env.TEST_PORT),database:'postgres',user:'probe',password:'TEST_PASSWORD'}
const ok=await measure({secret:readSecret},target)
assert.equal(ok.status,'healthy',ok.summary)
const denied=await measure({secret:()=>'invalid'},target)
assert.equal(denied.status,'unknown')
assert.ok(!JSON.stringify(denied).includes(readSecret('TEST_PASSWORD')))
console.log('PostgreSQL TLS • verified read-only probe and rejected credentials')
NODE
