#!/bin/sh
# Isolate checks for the optional module from desktop dependencies and data.
set -eu
cd "$(dirname "$0")/../delivery"
if [ -z "${PG_BIN:-}" ]; then
  PG_BIN="$(pg_config --bindir)"
fi
export PG_BIN
(
  cd crates/client-core
  cargo fmt --check
  cargo test --locked
  cargo clippy --locked --all-targets -- -D warnings
  cargo clippy --locked --target wasm32-unknown-unknown -- -D warnings
)
(
  cd services/delivery
  go mod verify
  go vet ./...
  dir="$(mktemp -d /tmp/vo-delivery-ci.XXXXXXXX)"
  cleanup() {
    if [ -f "$dir/data/postmaster.pid" ]; then
      "$PG_BIN/pg_ctl" -D "$dir/data" -w -m fast stop
    fi
    rm -rf -- "$dir"
  }
  trap cleanup EXIT
  trap 'exit 1' INT TERM
  "$PG_BIN/initdb" -D "$dir/data" --username=vo --encoding=UTF8 --no-locale --auth-local=trust --auth-host=reject >/dev/null
  "$PG_BIN/pg_ctl" -D "$dir/data" -l "$dir/pg.log" -o "-c listen_addresses='' -k $dir -p 5432" -w start
  export VIBEONE_TEST_DSN="host=$dir port=5432 dbname=postgres user=vo sslmode=disable"
  go test -race -count=1 ./...
)
npm run check
python3 -I tests/release_image_test.py
python3 -I tests/receive_release_test.py
python3 -I tests/verification_package_test.py
npm run verify:integrations
npm run verify:cluster
node --experimental-strip-types scripts/load-lab.ts --cluster --size 110 --clients 4 --cycles 2 --start direct
