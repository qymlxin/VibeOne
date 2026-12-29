#!/bin/bash -p
# Remote or independently managed Host. Never start the local Host or desktop worker.
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
unset CDPATH
incomplete() {
  printf '%s\n' '请复制整个 VibeOne Connect 文件夹。Copy the entire VibeOne Connect folder.' >&2
  exit 1
}
runtime="$(dirname "$0")/runtime"
[[ -d "$runtime" && ! -L "$runtime" ]] || incomplete
cd -P "$runtime" 2>/dev/null || incomplete
app="$PWD/VibeOne.app/Contents/MacOS/VibeOne"
[[ "$HOME" = /* && -f "$app" && -x "$app" && ! -L "$app" ]] || incomplete
printf '%s\n' '连接已有服务 · Connect to a VibeOne server' \
  '仅输入服务地址，不要粘贴口令或密钥。直接回车取消。' \
  'Enter an origin only. Never paste a password or key. Return cancels.'
printf '%s' 'https://vibeone.example.org > '
IFS= read -r origin || exit 0
[[ -n "$origin" ]] || exit 0
invalid() {
  printf '%s\n' '请输入 HTTPS 或本机回环地址，不要包含路径。Use HTTPS or loopback HTTP without a path.' >&2
  exit 1
}
origin=${origin%/}
pattern='^(https?)://([a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(:([1-9][0-9]{0,4}))?$'
[[ "$origin" =~ $pattern ]] || invalid
scheme=${BASH_REMATCH[1]}
host=$(printf '%s' "${BASH_REMATCH[2]}" | tr 'A-Z' 'a-z')
port=${BASH_REMATCH[4]:-}
if [[ "$scheme" == http ]]; then
  case "$host" in 127.0.0.1|localhost|'[::1]') ;; *) invalid ;; esac
fi
[[ -z "$port" ]] || (( port <= 65535 )) || invalid
case "$scheme:$port" in http:80|https:443) port='' ;; esac
# The packaged client's launchOrigin independently validates the canonical origin.
exec /usr/bin/env -i "HOME=$HOME" "PATH=$PATH" "LANG=en_US.UTF-8" \
  "TMPDIR=${TMPDIR:-/tmp}" "CHAT_ORIGIN=$scheme://$host${port:+:$port}" \
  "$app" "--user-data-dir=$HOME/Library/Application Support/VibeOne Connect"
