#!/bin/bash
# Dedicated mode for unloaded relay tests. Never starts a batch.
set -eu
cd "$(dirname "$0")"
if ! systemctl --user is-active --quiet noah-q485-relays; then
  if systemctl --user is-active --quiet noah-q485-web; then
    python3 - <<'PY'
import socket, json, os
with socket.socket(socket.AF_UNIX) as s:
    s.settimeout(2)
    s.connect(f'/run/user/{os.getuid()}/noah-motor-demo.sock')
    data = json.loads(s.makefile().readline())
    if data['pump'] is not False or (data.get('batch') or {}).get('status') == 'stopped':
        raise SystemExit('演練中或有暫停批次，請先停止並重設')
PY
    systemctl --user stop noah-q485-web
  fi
  systemctl --user stop noah-motor-demo 2>/dev/null || true
  if ss -Hltn 'sport = :3000' | grep -q .; then
    echo '3000 埠被其他程式使用，未切換至實體模式'
    exit 1
  fi
  systemd-run --user --collect --unit=noah-q485-relays "$PWD/start-simulation.sh" q485-relay
fi
if ! pgrep -u "$UID" -f "^(/usr/bin/)?python3 $PWD/q485/hmi.py$" >/dev/null; then
  systemd-run --user --collect --unit=noah-q485-panel --setenv=DISPLAY="${DISPLAY:-:0}" /usr/bin/python3 "$PWD/q485/hmi.py"
fi
curl --retry 10 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:3000/ -o /dev/null
systemctl --user is-active --quiet noah-q485-relays
if ! systemctl --user is-active --quiet noah-relay-panel; then
  systemd-run --user --collect --unit=noah-relay-panel --setenv=DISPLAY="${DISPLAY:-:0}" /usr/bin/python3 "$PWD/motor/panel.py" --relay-test
fi
exec chromium http://127.0.0.1:3000/
