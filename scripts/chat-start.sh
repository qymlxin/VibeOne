#!/bin/sh
# Start the single-user browser workspace from the source checkout.
set -eu
umask 077

if [ "$#" -ne 0 ]; then
  echo 'Use npm start without options. For a disposable workspace use npm run demo.' >&2
  exit 2
fi
case ${HOME:-} in
  /*) ;;
  *) echo 'HOME must be an absolute directory.' >&2; exit 2 ;;
esac
home=$(CDPATH='' cd -P "$HOME" && pwd -P)
root=$(pwd -P)
case "$home" in
  /|//|"$root"|"$root/"*) echo 'Use a home directory outside the source checkout.' >&2; exit 2 ;;
esac

data="$home/VibeOne-local-v1"
web="$root/apps/web/chat/dist"
target="$root/crates/local-host/target"
binary="$target/debug/vibeone-local"
if [ ! -f "$web/assets/apps/catalog.json" ] || [ ! -f "$web/index.html" ]; then
  npm run build:chat
fi
cargo build --locked --manifest-path crates/local-host/Cargo.toml --target-dir "$target"
if [ ! -e "$data" ] && [ ! -L "$data" ]; then
  env -i "$binary" init "$data"
fi

# Rust validates the directory and keys on every launch. Never accept a server
# profile, external bind address, database or credentials from the calling shell.
printf 'After the Host starts, open http://127.0.0.1:4320 and use the key in %s/owner.key\n' "$data"
exec env -i CHAT_LISTEN=127.0.0.1:4320 CHAT_WEB="$web" "$binary" serve "$data"
