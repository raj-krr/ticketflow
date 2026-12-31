#!/usr/bin/env bash
set -euo pipefail

# Synthetic health probe run every minute via cron on EC2.
# Publishes custom CloudWatch metric `TicketFlow/HealthCheckUp` (1 = healthy, 0 = down),
# which powers an SNS email alarm when the app goes down.
#
# Cron:
#   * * * * * /opt/ticketflow/scripts/healthcheck-alarm.sh >> /var/log/ticketflow-health.log 2>&1

HEALTH_URL="${HEALTH_URL:-https://tickets.rajkrr.dev/ready}"
AWS_REGION="${AWS_REGION:-us-east-1}"
NAMESPACE="TicketFlow"
METRIC_NAME="HealthCheckUp"

CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "${HEALTH_URL}" || echo "000")"
if [[ "${CODE}" == "200" ]]; then
  VALUE=1
else
  VALUE=0
fi

echo "[$(date -u +%FT%TZ)] Probe ${HEALTH_URL} -> HTTP ${CODE} (metric=${VALUE})"

if command -v aws >/dev/null 2>&1; then
  aws cloudwatch put-metric-data \
    --region "${AWS_REGION}" \
    --namespace "${NAMESPACE}" \
    --metric-name "${METRIC_NAME}" \
    --value "${VALUE}" \
    --unit Count
fi
