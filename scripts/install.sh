#!/usr/bin/env bash
set -euo pipefail

echo "=== Hermes Control Center — Raspberry Pi 16GB (ARM64) Installer ==="
echo "Target Host: 192.168.4.80:3000 | Remote Ollama: 192.168.4.46:11434"

mkdir -p ./data/hermes_logs ./data/hermes_sessions ./backups

if [ ! -f .env ]; then
  cp .env.example .env
  echo "[OK] Created .env from .env.example"
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] Docker is not installed. Install Docker Engine on Raspberry Pi OS (64-bit) first."
  exit 1
fi

echo "[INFO] Building ARM64 containers..."
docker compose build

echo "[OK] Installation complete. Run ./scripts/start.sh or 'docker compose up -d --build' to start."
