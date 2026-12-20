#!/bin/bash
set -eu
cd "$(dirname "$0")"
case "${1:-simulation}" in
  simulation) export HMI_CONFIG=config.example.json ;;
  q485-relay) export HMI_CONFIG=config.q485-relay.json ;;
  production) export HMI_CONFIG=config.production.json ;;
  q485) export HMI_CONFIG=config.q485.json ;;
  *) exit 2 ;;
esac
for runtime in "$(command -v node || true)" "$HOME"/.vscode-server/cli/servers/*/server/node; do
  if [[ -x "$runtime" ]] && [[ $("$runtime" -p 'process.versions.node.split(".")[0]') == 24 ]]; then
    if [[ $( "$runtime" -p 'require("./"+process.env.HMI_CONFIG).mode' ) != "${1:-simulation}" ]]; then
      echo '設定檔與所選模式不符，已取消啟動。' >&2
      exit 1
    fi
    exec "$runtime" server/index.js
  fi
done
echo '找不到 Node.js 24，請先安裝。' >&2
exit 1
