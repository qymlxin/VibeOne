#!/bin/sh
# Generate new local evaluation credentials. Never overwrite an existing file.
set -eu
test "$#" -eq 1 || { echo 'Usage: new-env.sh /absolute/new-file' >&2; exit 2; }
case "$1" in /*) ;; *) echo 'Use an absolute path outside the checkout' >&2; exit 2 ;; esac
test ! -e "$1" && test ! -L "$1" || { echo 'Destination exists' >&2; exit 2; }
umask 077
tmp=$(mktemp "$1.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
for name in VO_DB_BOOTSTRAP VO_DB_MIGRATE VO_DB_API VO_DB_WORKER \
    VO_PM_KEY VO_DEV_KEY VO_REVIEW_KEY VO_OPS_KEY VO_ADMIN_KEY VO_INTAKE_KEY; do
    value=$(openssl rand -hex 32)
    test "${#value}" -eq 64
    printf '%s=%s\n' "$name" "$value" >> "$tmp"
done
ln "$tmp" "$1"
