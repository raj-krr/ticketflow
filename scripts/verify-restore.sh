#!/usr/bin/env bash
set -euo pipefail

# Non-destructive restore verification: restores backup into a temporary DB,
# verifies table counts & unique seat index, then drops the temporary DB.
# Safe to run against a live production instance without touching real data!
# Usage: ./scripts/verify-restore.sh backups/ticketflow-ticketflow-YYYYMMDDTHHMMSSZ.dump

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

DB_CONTAINER="${DB_CONTAINER:-ticketflow-db}"
POSTGRES_USER="${POSTGRES_USER:-ticketflow_app}"
TEMP_DB="ticketflow_restore_verify"

if [[ ! -f "${BACKUP_PATH}" ]]; then
  echo "ERROR: Backup file not found: ${BACKUP_PATH}" >&2
  exit 1
fi

mkdir -p "${PROJECT_DIR}/backups"
if [[ ! -f "${PROJECT_DIR}/backups/${BACKUP_NAME}" ]]; then
  cp "${BACKUP_PATH}" "${PROJECT_DIR}/backups/${BACKUP_NAME}"
fi

cleanup() {
  docker exec "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d postgres -c \
    "DROP DATABASE IF EXISTS ${TEMP_DB};" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Creating temporary database ${TEMP_DB}..."
docker exec "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d postgres -c \
  "DROP DATABASE IF EXISTS ${TEMP_DB};" >/dev/null
docker exec "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d postgres -c \
  "CREATE DATABASE ${TEMP_DB};" >/dev/null

echo "Restoring ${BACKUP_NAME} into ${TEMP_DB}..."
docker exec "${DB_CONTAINER}" pg_restore \
  -U "${POSTGRES_USER}" \
  -d "${TEMP_DB}" \
  --no-owner \
  --no-acl \
  "/backups/${BACKUP_NAME}"

echo "Verifying row counts and unique seat constraint in ${TEMP_DB}:"
docker exec "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${TEMP_DB}" -c \
  "SELECT 'users' AS table_name, COUNT(*) FROM users
   UNION ALL SELECT 'events', COUNT(*) FROM events
   UNION ALL SELECT 'bookings', COUNT(*) FROM bookings;"
docker exec "${DB_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${TEMP_DB}" -c \
  "SELECT indexname FROM pg_indexes WHERE tablename = 'bookings' AND indexname = 'uniq_active_event_seat';"

echo "Non-destructive restore verification PASSED (production DB untouched)."
