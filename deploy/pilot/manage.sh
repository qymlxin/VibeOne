#!/usr/bin/env bash
# Offline host management. Run from the distribution directory after verifying its checksums.
set -euo pipefail
umask 077
fail_management() { printf '%s\n' "$1" >&2; exit 2; }
uid="$(id -u)"
[[ "$uid" != 0 ]] || fail_management "Run as the non-root owner of the instance."
[[ "${VIBEONE_IMAGE:-}" =~ ^[a-zA-Z0-9][a-zA-Z0-9.:/_@-]*$ ]] || fail_management "Set VIBEONE_IMAGE to the verified local service image."
network=none
if [[ "${1:-}" == --online ]]; then network=bridge; shift; fi
(( $# >= 2 )) || fail_management "Choose a command group and action. See the distribution guide."
group="$1"
action="$2"
shift 2
if [[ "$network" != none && "$group/$action" != identity/check && "$group/$action" != audit/collect ]]; then
  fail_management "Online mode is only for identity check or audit collect."
fi
if [[ "$network" == none && ( "$group/$action" == identity/check || "$group/$action" == audit/collect ) ]]; then
  fail_management "Review the destination and explicitly request --online for this operation."
fi
mounts=()
need_instance=yes
transfer=optional
case "$group/$action" in
  identity/check)
    if [[ "${1:-}" == --from || "${1:-}" == --from=* ]]; then
      need_instance=no
      transfer=read
    else
      set -- --dir /company "$@"
    fi
    ;;
  instance/check|connections/inventory|connections/history|connections/plan|connections/apply|connections/rollback|projects/plan|projects/add|identity/plan|identity/apply)
    set -- --dir /company "$@"
    ;;
  support/collect)
    [[ "$#" == 2 && "$1" == --to && "$2" =~ ^/transfer/[^/]+$ ]] || fail_management "Use support collect --to /transfer/NEW_FILE."
    need_instance=diagnose
    transfer=write
    set -- --dir /company "$@"
    ;;
  support/verify)
    [[ ( "$#" == 2 || ( "$#" == 4 && "$3" == --sha256 ) ) && "$1" == --from && "$2" =~ ^/transfer/[^/]+$ ]] || fail_management "Use support verify --from /transfer/FILE [--sha256 DIGEST]."
    need_instance=no
    transfer=read
    ;;
  snapshot/backup)
    need_instance=data
    transfer=write
    set -- --from /database "$@"
    ;;
  snapshot/verify|snapshot/drill|snapshot/restore|audit/collect|audit/verify)
    need_instance=no
    transfer=write
    [[ "$group/$action" != audit/verify ]] || transfer=read
    if [[ "$group/$action" == snapshot/verify || "$group/$action" == snapshot/drill ]]; then
      set -- --scratch /transfer "$@"
    fi
    ;;
  *) fail_management "Unsupported management operation.";;
esac
local_directory() {
  [[ -n "$1" && -d "$1" && ! -L "$1" ]] || fail_management "Expected an existing local directory without links."
  local dir
  dir="$(cd -- "$1" && pwd -P)"
  [[ "$dir" != / && "$dir" != *','* && "$dir" != *'"'* && "$dir" != *$'\n'* ]] || fail_management "Invalid mount directory."
  printf '%s' "$dir"
}
company=
if [[ "$need_instance" != no ]]; then
  company="$(local_directory "${VIBEONE_INSTANCE:-}")"
  if [[ "$need_instance" == diagnose ]]; then
    mounts+=(--mount "type=bind,src=$company,dst=/company,readonly")
  else
    [[ -f "$company/project.json" && -d "$company/data" && ! -L "$company/data" ]] || fail_management "Select an initialized instance."
    # Snapshot operations can need writable SQLite sidecars.
    if [[ "$need_instance" == data ]]; then
      mounts+=(--mount "type=bind,src=$company/data,dst=/database")
    else
      mounts+=(--mount "type=bind,src=$company,dst=/company")
    fi
  fi
fi
if [[ "$transfer" != optional || -n "${VIBEONE_TRANSFER:-}" ]]; then
  exchange="$(local_directory "${VIBEONE_TRANSFER:-}")"
  if [[ -z "$company" && -n "${VIBEONE_INSTANCE:-}" && -d "$VIBEONE_INSTANCE" ]]; then
    company="$(local_directory "$VIBEONE_INSTANCE")"
  fi
  if [[ -n "$company" && ( "$exchange/" == "$company/"* || "$company/" == "$exchange/"* ) ]]; then
    fail_management "Keep the transfer directory separate from the instance."
  fi
  access=,readonly
  [[ "$transfer" != write ]] || access=
  mounts+=(--mount "type=bind,src=$exchange,dst=/transfer$access")
fi
exec docker run --rm --pull never --read-only --network "$network" --cap-drop ALL \
  --security-opt no-new-privileges --user "$uid:$(id -g)" \
  --tmpfs /tmp:rw,nosuid,noexec,size=64m "${mounts[@]}" \
  "$VIBEONE_IMAGE" node --disable-warning=ExperimentalWarning --experimental-strip-types \
  "scripts/$group.ts" "$action" "$@"
