#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

# Read PORT from .env if present (default: 3000)
PORT=3000
if [[ -f .env ]]; then
  ENV_PORT="$(grep -E '^PORT=' .env | tail -n1 | cut -d'=' -f2- | tr -d '[:space:]"'\''' || true)"
  if [[ -n "$ENV_PORT" ]]; then
    PORT="$ENV_PORT"
  fi
fi

LAN_SUBNETS=("192.168.0.0/16" "172.16.0.0/12" "10.0.0.0/8")
UFW_OPENED=0
KEEPALIVE_PID=""
SERVER_PID=""

cleanup() {
  trap - EXIT INT TERM HUP
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -TERM "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [[ "$UFW_OPENED" -eq 1 ]]; then
    echo ""
    echo "🔒 Closing UFW firewall rules for port ${PORT}/tcp..."
    for cidr in "${LAN_SUBNETS[@]}"; do
      sudo ufw delete allow from "$cidr" to any port "$PORT" proto tcp >/dev/null 2>&1 || true
    done
    echo "✅ Firewall closed for port ${PORT}/tcp."
  fi
  if [[ -n "$KEEPALIVE_PID" ]]; then
    kill "$KEEPALIVE_PID" 2>/dev/null || true
  fi
  sudo -k 2>/dev/null || true
}

trap cleanup EXIT INT TERM HUP

if ! command -v ufw >/dev/null 2>&1; then
  echo "ufw not found; starting server without firewall changes."
  exec npm start
fi

echo "🔐 Requesting sudo once to temporarily open LAN/hotspot access on port ${PORT}/tcp..."
sudo -v

# Keep sudo ticket alive only while this script runs so cleanup can close UFW without prompting
(
  while kill -0 "$$" 2>/dev/null; do
    sleep 60
    sudo -n true 2>/dev/null || exit 0
  done
) &
KEEPALIVE_PID=$!

echo "🔓 Opening UFW port ${PORT}/tcp for local/hotspot subnets only..."
for cidr in "${LAN_SUBNETS[@]}"; do
  sudo ufw allow from "$cidr" to any port "$PORT" proto tcp comment "thai-song-race" >/dev/null
done
UFW_OPENED=1

if [[ ! -f server/dist/index.js ]]; then
  echo "📦 Building app first..."
  npm run build
fi

echo "🚀 Starting Thai Song Race (press Ctrl+C to stop and auto-close firewall)..."
node server/dist/index.js &
SERVER_PID=$!
wait "$SERVER_PID"
