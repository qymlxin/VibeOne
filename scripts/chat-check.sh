#!/bin/sh
# Run from the repository root. Never point these checks at an existing DB.
set -eu
if [ -z "${PG_BIN:-}" ]; then
  PG_BIN="$(pg_config --bindir)"
fi
dir="$(mktemp -d /tmp/vo-chat-ci.XXXXXXXX)"
cleanup() {
  if [ -f "$dir/data/postmaster.pid" ]; then
    "$PG_BIN/pg_ctl" -D "$dir/data" -w -m fast stop
  fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
"$PG_BIN/initdb" -D "$dir/data" --username=vo --encoding=UTF8 --no-locale --auth-local=trust --auth-host=reject >/dev/null
"$PG_BIN/pg_ctl" -D "$dir/data" -l "$dir/server.log" -o "-c listen_addresses='' -k $dir -p 5432" -w start
export CHAT_TEST_DATABASE_URL="host=$dir port=5432 dbname=postgres user=vo sslmode=disable"
(
  cd services/chat
  go mod verify
  go vet ./...
  go test -race -count=1 ./...
)
(
  cd tools/chat-intake
  go vet ./...
  go test -race -count=1 ./...
)
for project in client-core local-host history-import workspace-tools chat-cli; do
  (
    cd "crates/$project"
    cargo fmt --check
    cargo clippy --locked --all-targets -- -D warnings
    cargo test --locked
  )
done

cargo clippy --locked --manifest-path crates/client-core/Cargo.toml --target wasm32-unknown-unknown -- -D warnings

# The parser remains a development feature. Keep the distributed CLI lean.
(
  cd crates/chat-cli
  cargo clippy --locked --all-targets --features app-syntax -- -D warnings
  cargo test --locked --features app-syntax
  cargo build --locked --features app-syntax --target-dir target
)
for app in "$PWD"/examples/chat-plugins/*; do
  crates/chat-cli/target/debug/vibeone-chat plugins check "$app" --syntax
done
