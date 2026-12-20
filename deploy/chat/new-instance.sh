#!/bin/sh
# Create one private local trial, never overwriting or printing credentials.
set -eu
umask 077
fail() { echo "$1" >&2; exit 2; }
[ "$#" -ge 1 ] && [ "$#" -le 2 ] || fail 'Usage: new-instance.sh /absolute/new-directory [port]'
case "$1" in
  *[!A-Za-z0-9_./-]*) fail 'Use a simple path without whitespace' ;;
  /*) ;;
  *) fail 'Use an absolute path' ;;
esac
port=${2:-8443}
case "$port" in 0*|*[!0-9]*) fail 'Use a port from 1024 to 65535' ;; esac
[ "$port" -ge 1024 ] && [ "$port" -le 65535 ] || fail 'Use a port from 1024 to 65535'
repo=$(cd "$(dirname "$0")/../.." && pwd -P)
base=$(cd "$(dirname "$1")" && pwd -P)
case "$base/" in "$repo/"*) fail 'Use a directory outside the checkout' ;; esac
dir="$base/$(basename "$1")"
mkdir "$dir"
mkdir "$dir/tls"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 2 \
  -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' \
  -keyout "$dir/tls/server.key" -out "$dir/tls/server.crt" 2>/dev/null
# The parent remains mode 0700. Only the gateway gets read-only file mounts.
chmod 0444 "$dir/tls/server.key" "$dir/tls/server.crt"
name=vochat$(openssl rand -hex 8)
{
  printf 'COMPOSE_PROJECT_NAME=%s\nVO_CHAT_IMAGE=vibeone-chat:%s\n' "$name" "$name"
  printf 'VO_CHAT_PORT=%s\nVO_CHAT_TLS=%s/tls\n' "$port" "$dir"
  for var in VO_CHAT_DB_BOOTSTRAP VO_CHAT_DB_USER VO_CHAT_OWNER VO_CHAT_VIEWER VO_CHAT_NODE; do
    value=$(openssl rand -hex 32)
    [ "${#value}" -eq 64 ]
    printf '%s=%s\n' "$var" "$value"
  done
} > "$dir/instance.env"
