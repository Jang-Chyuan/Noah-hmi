#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
for runtime in "$(command -v node || true)" "$HOME"/.vscode-server/cli/servers/*/server/node; do
  if [[ -x "$runtime" ]] && [[ $("$runtime" -p 'process.versions.node.split(".")[0]') == 24 ]]; then
    exec "$runtime" monitor/server.js
  fi
done
exit 1
