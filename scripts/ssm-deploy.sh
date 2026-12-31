#!/usr/bin/env bash
set -euo pipefail

# Executed remotely on EC2 via AWS SSM Run Command (zero SSH keys required).
# Usage:
#   ./scripts/ssm-deploy.sh <aws_region> <ecr_registry> <api_image_repo> <web_image_repo> [target_tag]

AWS_REGION="$1"
REGISTRY="$2"
API_REPO="$3"
WEB_REPO="$4"
TARGET_TAG="${5:-}"

export HOME="${HOME:-/root}"
cd /opt/ticketflow

if [[ -d .git ]]; then
  git -c safe.directory=/opt/ticketflow fetch origin main
  git -c safe.directory=/opt/ticketflow reset --hard origin/main
fi

chmod +x scripts/*.sh

aws ecr get-login-password --region "${AWS_REGION}" | \
  docker login --username AWS --password-stdin "${REGISTRY}"

if [[ -z "${TARGET_TAG}" && -f .deploy-state/previous_tag ]]; then
  TARGET_TAG="$(cat .deploy-state/previous_tag)"
  echo "Resolved rollback target from .deploy-state/previous_tag: ${TARGET_TAG}"
fi

if [[ -z "${TARGET_TAG}" ]]; then
  echo "ERROR: No target tag supplied and .deploy-state/previous_tag does not exist." >&2
  exit 1
fi

bash scripts/deploy-rolling.sh "${API_REPO}" "${WEB_REPO}" "${TARGET_TAG}"
