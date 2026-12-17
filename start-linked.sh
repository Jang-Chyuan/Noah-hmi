#!/bin/bash
set -eu
cd "$(dirname "$0")"
if systemctl --user is-active --quiet noah-q485-relays; then
  systemctl --user stop noah-q485-relays
  systemctl --user stop noah-relay-panel 2>/dev/null || true
fi
if ! systemctl --user is-active --quiet noah-q485-web; then
  if systemctl --user is-active --quiet noah-hmi-sim; then
    systemctl --user stop noah-hmi-sim
  fi
  systemd-run --user --collect --unit=noah-q485-web "$PWD/start-simulation.sh" q485
fi
if ! pgrep -u "$UID" -f "^(/usr/bin/)?python3 $PWD/q485/hmi.py$" >/dev/null; then
  systemd-run --user --collect --unit=noah-q485-panel --setenv=DISPLAY="${DISPLAY:-:0}" /usr/bin/python3 "$PWD/q485/hmi.py"
fi
curl --retry 10 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:3000/ -o /dev/null
if ! systemctl --user is-active --quiet noah-motor-demo; then
  systemd-run --user --collect --unit=noah-motor-demo --setenv=DISPLAY="${DISPLAY:-:0}" /usr/bin/python3 "$PWD/motor/panel.py" --demo
fi
exec chromium http://127.0.0.1:3000/
