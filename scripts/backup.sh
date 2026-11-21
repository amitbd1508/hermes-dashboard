#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="./backups"
DB_FILE="./data/hermes_control_center.db"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
TARGET="${BACKUP_DIR}/hermes_control_center_${TIMESTAMP}.db"

mkdir -p "${BACKUP_DIR}"

if [ -f "${DB_FILE}" ]; then
  sqlite3 "${DB_FILE}" ".backup '${TARGET}'"
  gzip -f "${TARGET}"
  echo "[OK] SQLite hot backup created: ${TARGET}.gz"
else
  echo "[WARN] Database file ${DB_FILE} not found."
fi
