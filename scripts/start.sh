#!/usr/bin/env bash
set -euo pipefail

echo "Starting Hermes Control Center on http://192.168.4.80:3000 ..."
docker compose up -d --build
docker compose ps
