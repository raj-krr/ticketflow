#!/usr/bin/env bash
set -euo pipefail

# Ubuntu 24.04 EC2 Free Tier bootstrap script (t3.micro, 20 GB gp3).
# Run as root: sudo bash scripts/ec2-bootstrap.sh
# Note: AWS SSM Agent is pre-installed on Ubuntu 24.04 AMIs — port 22 can stay closed!

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash scripts/ec2-bootstrap.sh" >&2
  exit 1
fi

echo "[1/6] Installing base packages, Nginx, Certbot, UFW, Fail2Ban, and AWS CLI..."
apt-get update -y
apt-get install -y ca-certificates curl gnupg lsb-release ufw fail2ban nginx certbot python3-certbot-nginx awscli

echo "[2/6] Configuring 2GB swap (critical for 6 containers on t3.micro)..."
if [[ ! -f /swapfile ]]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "[3/6] Installing Docker Engine & Compose plugin..."
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "${VERSION_CODENAME}") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

systemctl enable --now docker
if id ubuntu >/dev/null 2>&1; then
  usermod -aG docker ubuntu
fi

echo "[4/6] Configuring UFW firewall (80 & 443 public; OpenSSH optional if using SSM only)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow OpenSSH
ufw --force enable

echo "[5/6] Enabling Fail2Ban & verifying SSM agent..."
systemctl enable --now fail2ban
snap list amazon-ssm-agent >/dev/null 2>&1 && systemctl status snap.amazon-ssm-agent.amazon-ssm-agent.service --no-pager || true

echo "[6/6] Preparing /opt/ticketflow and Certbot directories..."
mkdir -p /opt/ticketflow /var/www/certbot
touch /var/log/ticketflow-backup.log /var/log/ticketflow-health.log
if id ubuntu >/dev/null 2>&1; then
  chown -R ubuntu:ubuntu /opt/ticketflow /var/log/ticketflow-backup.log /var/log/ticketflow-health.log
fi

echo "Bootstrap complete! Next: create /opt/ticketflow/.env, enable systemd/ticketflow.service, and issue Certbot TLS."
