#!/bin/bash
# Run only after the old backend has stopped. Never start a transfer.
set -eu
cd "$(dirname "$0")"
if ss -Hltn 'sport = :3000' | grep -q .; then
  echo 'HMI 正在運作，請先確認停機並停止舊服務。' >&2
  exit 1
fi
mode=q485-relay
if [[ -e data/operation-mode ]]; then mode=$(cat data/operation-mode); fi
case "$mode" in
  q485-relay)
    if ! pgrep -u "$UID" -f "^(/usr/bin/)?python3 $PWD/q485/hmi.py$" >/dev/null; then
      systemd-run --user --collect --unit=noah-q485-panel --setenv=DISPLAY="${DISPLAY:-:0}" /usr/bin/python3 "$PWD/q485/hmi.py"
    fi
    exec ./start-simulation.sh q485-relay ;;
  production)
    if pgrep -u "$UID" -f 'python3 .*q485/hmi.py' >/dev/null; then
      echo '請關閉模擬器，保留 PORT 1、4 測試接線。' >&2
      exit 1
    fi
    [ "${1:-}" = "--confirm-real-meters" ] || { echo '檢查現場互鎖、急停、管路與 PORT 2 各表站號與計量方向後，使用 --confirm-real-meters 確認。' >&2; exit 1; }
    export HMI_REAL_METERS=confirmed
    exec ./start-simulation.sh production ;;
  *) echo '運作模式錯誤' >&2; exit 1 ;;
esac
