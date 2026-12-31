#!/usr/bin/env bash
set -euo pipefail

# Destructive restore of a PostgreSQL .dump backup created by backup-db.sh.
# Usage: ./scripts/restore-db.sh backups/ticketflow-ticketflow-20261231T020000Z.dump

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <path-to-backup.dump>" >&2
  exit 1
fi

BACKUP_PATH="$1"
BACKUP_NAME="$(basename "${BACKUP_PATH}")"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ -f "${PROJECT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${PROJECT_DIR}/.env"
  set +a
fi

if [[ ! -f "${BACKUP_PATH}" ]]; then
  echo "ERROR: Backup file not found: ${BACKUP_PATH}" >&2
  exit 1
fi

DB_CONTAINER="${DB_CONTAINER:-ticketflow-db}"
POSTGRES_DB="${POSTGRES_DB:-ticketflow}"
POSTGRES_USER="${POSTGRES_USER:-ticketflow_app}"

mkdir -p "${PROJECT_DIR}/backups"
if [[ ! -f "${PROJECT_DIR}/backups/${BACKUP_NAME}" ]]; then
  cp "${BACKUP_PATH}" "${PROJECT_DIR}/backups/${BACKUP_NAME}"
fi

echo "[$(date -u +%FT%TZ)] Restoring ${BACKUP_NAME} into ${POSTGRES_DB}..."
docker exec "${DB_CONTAINER}" pg_restore \
  -U "${POSTGRES_USER}" \
  -d "${POSTGRES_DB}" \
  --clean \
  --if-exists \
  --no-owner \
  --no-acl \
  "/backups/${BACKUP_NAME}"

echo "[$(date -u +%FT%TZ)] Verifying restored table row counts:"
docker exec "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -c \
  "SELECT 'users' AS table_name, COUNT(*) FROM users
   UNION ALL SELECT 'events', COUNT(*) FROM events
   UNION ALL SELECT 'bookings', COUNT(*) FROM bookings;"

echo "[$(date -u +%FT%TZ)] Restore complete and verified."
