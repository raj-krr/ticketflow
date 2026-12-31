#!/usr/bin/env bash
set -euo pipefail

# Compressed PostgreSQL backup (pg_dump custom format) with local retention
# and optional encrypted upload to Amazon S3 via EC2 IAM Role (zero static keys).
# Cron (daily 02:00 UTC):
#   0 2 * * * /opt/ticketflow/scripts/backup-db.sh >> /var/log/ticketflow-backup.log 2>&1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ -f "${PROJECT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${PROJECT_DIR}/.env"
  set +a
fi

DB_CONTAINER="${DB_CONTAINER:-ticketflow-db}"
POSTGRES_DB="${POSTGRES_DB:-ticketflow}"
POSTGRES_USER="${POSTGRES_USER:-ticketflow_app}"
BACKUP_DIR="${PROJECT_DIR}/backups"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
S3_BACKUP_PREFIX="${S3_BACKUP_PREFIX:-db-backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="ticketflow-${POSTGRES_DB}-${TIMESTAMP}.dump"

mkdir -p "${BACKUP_DIR}"

echo "[$(date -u +%FT%TZ)] Starting PostgreSQL backup: ${BACKUP_FILE}"
docker exec "${DB_CONTAINER}" pg_dump \
  -U "${POSTGRES_USER}" \
  -d "${POSTGRES_DB}" \
  -Fc \
  --no-owner \
  --no-acl \
  -f "/backups/${BACKUP_FILE}"

if [[ ! -s "${BACKUP_DIR}/${BACKUP_FILE}" ]]; then
  echo "ERROR: Backup file missing or empty!" >&2
  exit 1
fi

SIZE="$(du -h "${BACKUP_DIR}/${BACKUP_FILE}" | cut -f1)"
echo "[$(date -u +%FT%TZ)] Backup complete: ${BACKUP_DIR}/${BACKUP_FILE} (${SIZE})"

if [[ -n "${S3_BUCKET:-}" ]] && command -v aws >/dev/null 2>&1; then
  REGION_ARGS=()
  if [[ -n "${AWS_REGION:-}" ]]; then
    REGION_ARGS=(--region "${AWS_REGION}")
  fi
  S3_URI="s3://${S3_BUCKET}/${S3_BACKUP_PREFIX}/${BACKUP_FILE}"
  echo "[$(date -u +%FT%TZ)] Uploading encrypted backup to ${S3_URI}"
  aws s3 cp "${BACKUP_DIR}/${BACKUP_FILE}" "${S3_URI}" --sse AES256 "${REGION_ARGS[@]}"
  echo "[$(date -u +%FT%TZ)] S3 upload complete."
else
  echo "[$(date -u +%FT%TZ)] Skipping S3 upload (S3_BUCKET unset or aws CLI missing)."
fi

find "${BACKUP_DIR}" -type f -name "ticketflow-*.dump" -mtime +"${RETENTION_DAYS}" -delete
echo "[$(date -u +%FT%TZ)] Pruned local backups older than ${RETENTION_DAYS} days."
