#!/bin/bash -p
# An explicit, per-launch choice. Start.command always runs temporarily.
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset CDPATH
fail() { printf 'VibeOne · %s\n' "$1" >&2; exit 1; }
[[ "$HOME" = /* && -d "$HOME" ]] || fail 'Use a private home directory.'
[[ "${VO_PERSONAL_PORT:-4331}" = 4331 ]] || fail 'Local data mode requires 127.0.0.1:4331.'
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
profile="$data/desktop-local"
for item in "$app" "$host" VibeOne.app/Contents/Resources/vibeone-tools; do
  [[ -f "$item" && -x "$item" && ! -L "$item" ]] || incomplete
done
[[ -f web/index.html && ! -L web && ! -L web/index.html ]] || incomplete
printf '%s\n' \
  'VibeOne · 保留本机数据 / Keep local data' \
  '正常退出时明文保存显示偏好、随手记和事项看板。' \
  'Normal quit saves appearance, journal and board data in plaintext.' \
  '~/VibeOne-personal-v1/desktop-local-data.json' \
  '勿在笔记或看板中填写密钥。下次仍需登录并信任插件。' \
  'Do not enter secrets. Sign in and approve Apps again each time.' \
  '强制结束可能丢失本次更改。正常退出桌面会停止本机 Host。' \
  'Quit the app normally to save and stop this Host. Force quit may lose changes.'
printf '%s' '输入 KEEP 继续，直接回车取消 / Type KEEP to continue, Enter to cancel > '
if ! IFS= read -r choice || [[ "$choice" != KEEP ]]; then
  printf '%s\n' '已取消 / Cancelled'
  exit 0
fi
clean=(/usr/bin/env -i "HOME=$HOME" "PATH=$PATH" "LANG=en_US.UTF-8" "TMPDIR=${TMPDIR:-/tmp}")
[[ ! -L "$data" ]] || fail 'Invalid personal directory.'
if [[ ! -e "$data" ]]; then
  "${clean[@]}" "$host" init "$data" >/dev/null || fail 'Could not initialize private Host.'
fi
private() {
  [[ -d "$1" && ! -L "$1" && "$(stat -f '%u:%Lp' "$1")" = "$UID:700" ]]
}
private "$data" || fail 'Use a private personal directory.'
if [[ ! -e "$profile" ]]; then mkdir -m 700 "$profile" || fail 'Could not create a private profile.'; fi
private "$profile" || fail 'Use a private desktop profile.'
printf '登录密钥文件 / Access key file · %s/owner.key\n' "$data"
exec "${clean[@]}" CHAT_ORIGIN=http://127.0.0.1:4331 "$app" "--user-data-dir=$profile" --keep-personal-data
