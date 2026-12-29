#!/bin/bash -p
# macOS Finder entry point. Only the independently packaged Rust Host owns data.
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset CDPATH
incomplete() {
  printf '%s\n' '请复制整个 VibeOne Connect 文件夹。Copy the entire VibeOne Connect folder.' >&2
  exit 1
}
runtime="$(dirname "$0")/runtime"
[[ -d "$runtime" && ! -L "$runtime" ]] || incomplete
cd -P "$runtime" 2>/dev/null || incomplete
app="$PWD/VibeOne.app/Contents/MacOS/VibeOne"
host="$PWD/vibeone-local"
data="$HOME/VibeOne-personal-v1"
port=${VO_PERSONAL_PORT:-4331}
fail() { printf 'VibeOne · %s\n' "$1" >&2; exit 1; }
[[ "$HOME" = /* && -d "$HOME" && ! -L "$data" ]] || fail 'Invalid personal data directory.'
[[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && (( port >= 1024 && port <= 65535 )) || fail 'Invalid port.'
for item in "$app" "$host" VibeOne.app/Contents/Resources/vibeone-tools; do
  [[ -f "$item" && -x "$item" && ! -L "$item" ]] || incomplete
done
[[ -f web/index.html && ! -L web && ! -L web/index.html ]] || incomplete
listen="127.0.0.1:$port"
origin="http://$listen"
clean=(/usr/bin/env -i "HOME=$HOME" "PATH=$PATH" "LANG=en_US.UTF-8" "TMPDIR=${TMPDIR:-/tmp}")
work=$(mktemp -d /tmp/vibeone-personal.XXXXXXXX)
cleanup() {
  trap - EXIT INT TERM HUP
  # Bash tracks live jobs. A desktop closed hours ago may have a recycled PID.
  jobs -pr > "$work/jobs"
  while read -r child; do
    kill -TERM "$child" 2>/dev/null || true
  done < "$work/jobs"
  wait || true
  rm -f "$work/jobs" "$work/host.log"
  rmdir "$work"
}
trap cleanup EXIT
trap 'exit 0' INT TERM HUP

if [[ ! -e "$data" ]]; then
  "${clean[@]}" "$host" init "$data" >/dev/null || fail 'Could not create the private Host directory.'
fi
"${clean[@]}" CHAT_LISTEN="$listen" CHAT_WEB="$PWD/web" "$host" serve "$data" 2>"$work/host.log" &
server=$!
ready() {
  grep -Fxq "VibeOne local Host listening on $listen" "$work/host.log" &&
    curl -q -fsS --noproxy '*' --max-time 1 "$origin/healthz" 2>/dev/null | grep -Fxq '{"status":"ok"}' &&
    kill -0 "$server" 2>/dev/null
}
for ((i=0; i<100; i++)); do
  kill -0 "$server" 2>/dev/null || break
  ready && break
  sleep 0.1
done
ready || fail "Cannot start $origin. Check the port and private data directory."
printf 'VibeOne · %s\n登录密钥文件 / Access key file · %s/owner.key\n' "$origin" "$data"
printf '请保留本窗口。关闭桌面后仍可使用浏览器。按 Ctrl+C 停止本机 Host 和桌面。\nKeep this terminal open. Ctrl+C stops the Host and desktop.\n'
"${clean[@]}" CHAT_ORIGIN="$origin" "$app" "--user-data-dir=$data/desktop" &
wait "$server" || fail 'Local Host stopped unexpectedly.'
