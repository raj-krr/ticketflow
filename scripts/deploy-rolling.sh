#!/usr/bin/env bash
set -euo pipefail

# Zero-downtime rolling deployment across api-1 -> api-2 -> worker -> nginx
# with automatic rollback to the previous healthy ECR tag if ANY health check fails.
#
# Usage:
#   ./scripts/deploy-rolling.sh <api_image_repo> <web_image_repo> <target_tag>

if [[ $# -lt 3 ]]; then
  echo "Usage: $0 <api_image_repo> <web_image_repo> <target_tag>" >&2
  exit 1
fi

API_IMAGE_REPO="$1"
WEB_IMAGE_REPO="$2"
TARGET_TAG="$3"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_DIR}"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

HTTP_PORT="${HTTP_PORT:-8080}"
SKIP_PULL="${SKIP_PULL:-false}"
HEALTH_RETRIES="${HEALTH_RETRIES:-18}"
STATE_DIR="${PROJECT_DIR}/.deploy-state"
mkdir -p "${STATE_DIR}"

PREVIOUS_TAG=""
if [[ -f "${STATE_DIR}/active_tag" ]]; then
  PREVIOUS_TAG="$(cat "${STATE_DIR}/active_tag")"
fi

export API_IMAGE="${API_IMAGE_REPO}"
export WEB_IMAGE="${WEB_IMAGE_REPO}"

wait_container_healthy() {
  local container="$1"
  for i in $(seq 1 "${HEALTH_RETRIES}"); do
    local status
    status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${container}" 2>/dev/null || echo "missing")"
    if [[ "${status}" == "healthy" ]]; then
      echo "  [OK] ${container} is healthy (attempt ${i})."
      return 0
    fi
    echo "  Waiting for ${container} (status=${status}, attempt ${i}/${HEALTH_RETRIES})..."
    sleep 4
  done
  echo "  [FAIL] ${container} failed health check!" >&2
  docker logs --tail 40 "${container}" >&2 || true
  return 1
}

wait_public_ready() {
  for i in $(seq 1 10); do
    local api_code web_code
    api_code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HTTP_PORT}/ready" || true)"
    web_code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HTTP_PORT}/" || true)"
    if [[ "${api_code}" == "200" && "${web_code}" == "200" ]]; then
      echo "  [OK] Public Nginx verified (/ready=200, /=200)."
      return 0
    fi
    echo "  Waiting for public Nginx (/ready=${api_code}, /=${web_code}, attempt ${i}/10)..."
    sleep 3
  done
  return 1
}

rollback_all() {
  if [[ -z "${PREVIOUS_TAG}" || "${PREVIOUS_TAG}" == "${TARGET_TAG}" ]]; then
    echo "CRITICAL: No previous healthy tag recorded for automatic rollback." >&2
    exit 1
  fi
  echo "================================================================" >&2
  echo "ROLLING BACK to previous healthy tag: ${PREVIOUS_TAG}" >&2
  echo "================================================================" >&2
  export API_TAG="${PREVIOUS_TAG}"
  export WEB_TAG="${PREVIOUS_TAG}"
  docker compose up -d --no-deps api-1 api-2 worker nginx
  wait_container_healthy ticketflow-api-1 || true
  wait_container_healthy ticketflow-api-2 || true
  wait_container_healthy ticketflow-worker || true
  wait_public_ready || true
  echo "Rollback completed to ${PREVIOUS_TAG}." >&2
  exit 1
}

echo "================================================================"
echo "TicketFlow Zero-Downtime Rolling Deploy"
echo "  Previous tag : ${PREVIOUS_TAG:-<none>}"
echo "  Target tag   : ${TARGET_TAG}"
echo "================================================================"

# Ensure core backing services are healthy first
docker compose up -d db redis
wait_container_healthy ticketflow-db
wait_container_healthy ticketflow-redis

export API_TAG="${TARGET_TAG}"
export WEB_TAG="${TARGET_TAG}"

if [[ "${SKIP_PULL}" != "true" ]]; then
  echo "Pulling ECR images for tag ${TARGET_TAG}..."
  docker pull "${API_IMAGE}:${TARGET_TAG}"
  docker pull "${WEB_IMAGE}:${TARGET_TAG}"
fi

# Step 1: Roll api-1 while api-2 serves 100% of live traffic
echo "[1/4] Rolling api-1 -> ${TARGET_TAG} (api-2 stays live)..."
docker compose up -d --no-deps --force-recreate api-1
if ! wait_container_healthy ticketflow-api-1; then
  rollback_all
fi

# Step 2: Roll api-2 while updated api-1 serves 100% of live traffic
echo "[2/4] Rolling api-2 -> ${TARGET_TAG} (api-1 stays live)..."
docker compose up -d --no-deps --force-recreate api-2
if ! wait_container_healthy ticketflow-api-2; then
  rollback_all
fi

# Step 3: Roll BullMQ background worker
echo "[3/4] Rolling worker -> ${TARGET_TAG}..."
docker compose up -d --no-deps --force-recreate worker
if ! wait_container_healthy ticketflow-worker; then
  rollback_all
fi

# Step 4: Roll Nginx + React SPA container and verify live traffic
echo "[4/4] Rolling nginx + SPA -> ${TARGET_TAG}..."
docker compose up -d --no-deps --force-recreate nginx
if ! wait_public_ready; then
  rollback_all
fi

# Record healthy state for future rollbacks & systemd reboot recovery
if [[ -n "${PREVIOUS_TAG}" ]]; then
  echo "${PREVIOUS_TAG}" > "${STATE_DIR}/previous_tag"
fi
echo "${TARGET_TAG}" > "${STATE_DIR}/active_tag"

docker image prune -f >/dev/null 2>&1 || true

echo "================================================================"
echo "Deployment SUCCEEDED! Active tag: ${TARGET_TAG}"
echo "Previous rollback tag: ${PREVIOUS_TAG:-<none>}"
echo "================================================================"
