#!/usr/bin/env bash
set -euo pipefail

# One-command deployment script for Ubuntu / Debian CloudStack VMs.
# Usage:
#   ./scripts/deploy-cloudstack.sh              # serves on port 80 (default for VM)
#   HOST_PORT=3000 ./scripts/deploy-cloudstack.sh
#   DOMAIN=songs.example.com ./scripts/deploy-cloudstack.sh  # automatic HTTPS via Caddy

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_DIR"

HOST_PORT="${HOST_PORT:-80}"
DOMAIN="${DOMAIN:-}"

echo "🍪🎄 Deploying Thai Song Race on CloudStack VM..."

# 1. Install Docker + Compose plugin if missing (Ubuntu/Debian)
if ! command -v docker >/dev/null 2>&1; then
  echo "📦 Installing Docker..."
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

DOCKER_CMD="docker"
if ! docker info >/dev/null 2>&1; then
  DOCKER_CMD="sudo docker"
fi

# 2. Initialize .env if missing
if [ ! -f .env ]; then
  RAND_PW="$(openssl rand -hex 8 2>/dev/null || echo "christmas2026")"
  cp .env.example .env
  sed -i "s|^HOST_PORT=.*|HOST_PORT=${HOST_PORT}|" .env
  sed -i "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=${RAND_PW}|" .env
  if [ -n "$DOMAIN" ]; then
    sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env
    sed -i "s|^HOST_PORT=.*|HOST_PORT=3000|" .env
  fi
  echo "🔐 Created .env with generated ADMIN_PASSWORD=${RAND_PW}"
else
  echo "✅ Using existing .env"
fi

# 3. Open UFW firewall port if UFW is active
if command -v ufw >/dev/null 2>&1 && sudo ufw status 2>/dev/null | grep -q "Status: active"; then
  if [ -n "$DOMAIN" ]; then
    sudo ufw allow 80/tcp >/dev/null || true
    sudo ufw allow 443/tcp >/dev/null || true
  else
    sudo ufw allow "${HOST_PORT}/tcp" >/dev/null || true
  fi
  echo "🛡️  Updated UFW firewall rules"
fi

# 4. Build and launch containers
echo "🚀 Building and starting Docker containers..."
if [ -n "$DOMAIN" ]; then
  $DOCKER_CMD compose --profile https up -d --build
else
  $DOCKER_CMD compose up -d --build
fi

# 5. Wait for health check
echo "⏳ Waiting for server health check..."
CHECK_PORT="${HOST_PORT}"
if [ -n "$DOMAIN" ]; then
  CHECK_PORT="3000"
fi
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${CHECK_PORT}/api/health" >/dev/null 2>&1; then
    echo "✅ Server is healthy!"
    break
  fi
  sleep 1
done

PUBLIC_IP="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
echo ""
echo "============================================================"
echo "🎉 Thai Song Race is live!"
if [ -n "$DOMAIN" ]; then
  echo "   URL      : https://${DOMAIN}"
  echo "   Admin UI : https://${DOMAIN}/admin"
  echo "   CloudStack Network Reminder: Allow inbound TCP 80 & 443"
else
  if [ "$HOST_PORT" = "80" ]; then
    echo "   URL      : http://${PUBLIC_IP}"
    echo "   Admin UI : http://${PUBLIC_IP}/admin"
  else
    echo "   URL      : http://${PUBLIC_IP}:${HOST_PORT}"
    echo "   Admin UI : http://${PUBLIC_IP}:${HOST_PORT}/admin"
  fi
  echo "   CloudStack Network Reminder: Allow inbound TCP ${HOST_PORT}"
  echo "   (in CloudStack UI -> Network -> Public IP -> Firewall & Port Forwarding)"
fi
echo "============================================================"
