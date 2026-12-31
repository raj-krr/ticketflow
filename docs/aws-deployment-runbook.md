# AWS Production Deployment Runbook (TicketFlow)

Free-Tier-friendly deployment guide using **zero static AWS keys** (GitHub OIDC + EC2 IAM Instance Profile), **zero SSH keys** (AWS SSM Run Command), **Trivy scanning**, **Amazon ECR**, **S3**, **Certbot TLS**, and **CloudWatch Logs + SNS email alerting**.

> Set a **\$1–\$5 AWS Billing Budget alert** before provisioning resources, and delete all resources after review.

---

## 1. Create Amazon ECR Repositories (2 Private Repos)
1. **ECR → Repositories → Create repository**:
   - `ticketflow-api` (Private, Scan on push optional since Trivy scans in CI)
   - `ticketflow-web` (Private)
2. Apply [infra/ecr-lifecycle-policy.json](../infra/ecr-lifecycle-policy.json) to both repositories so only the last **5 images** are retained (stays inside the 500 MB Free Tier).

## 2. Create Private Amazon S3 Bucket
1. Name: e.g. `ticketflow-assets-backups-<unique-suffix>` (`us-east-1`).
2. **Block all public access:** ON *(event banners are served securely via 1-hour presigned GET URLs!)*
3. **Bucket Versioning:** Enabled.
4. **Default encryption:** SSE-S3 (`AES256`).
5. **Lifecycle Rule:** expire `db-backups/` objects after `30` days (noncurrent versions after `7` days).

## 3. IAM Roles (Least Privilege — Zero Static Keys)

### A. EC2 Instance Profile (`TicketFlowEC2Role`)
- Trusted entity: AWS service → **EC2**.
- Attach managed policy: **`AmazonSSMManagedInstanceCore`** (enables AWS SSM Run Command so port `22` can stay closed!).
- Attach custom inline policy from [infra/iam/ec2-instance-policy.json](../infra/iam/ec2-instance-policy.json) (replace `<S3_BUCKET_NAME>`).

### B. GitHub Actions OIDC Provider & Role (`TicketFlowGitHubDeployRole`)
1. **IAM → Identity providers → Add provider**:
   - Type: `OpenID Connect`
   - Provider URL: `https://token.actions.githubusercontent.com`
   - Audience: `sts.amazonaws.com`
2. **IAM → Roles → Create role → Custom trust policy**:
   - Paste [infra/iam/github-oidc-trust-policy.json](../infra/iam/github-oidc-trust-policy.json) (replace `<AWS_ACCOUNT_ID>`, `<GITHUB_OWNER>`, `<GITHUB_REPO>`).
   - Attach inline policy from [infra/iam/github-oidc-permissions-policy.json](../infra/iam/github-oidc-permissions-policy.json).
3. In GitHub **Settings → Secrets and variables → Actions → Variables** (not Secrets — none of these are private keys!):
   - `AWS_REGION` = `us-east-1`
   - `AWS_DEPLOY_ROLE_ARN` = `arn:aws:iam::<ACCOUNT_ID>:role/TicketFlowGitHubDeployRole`
   - `EC2_INSTANCE_ID` = `<i-xxxxxxxxx>`

## 4. Launch & Bootstrap EC2 (`t3.micro`, 20 GB `gp3`)
- OS: **Ubuntu Server 24.04 LTS**
- IAM instance profile: **`TicketFlowEC2Role`**
- Security Group inbound rules:
  - `HTTP (80)` → `0.0.0.0/0`
  - `HTTPS (443)` → `0.0.0.0/0`
  - *(Keep `5432`, `6379`, and `5000` completely closed! Use `SSH (22)` from `My IP` only if bootstrapping manually, then remove port `22` once SSM shows **Online** in Systems Manager → Fleet Manager.)*
- DNS: point `tickets.rajkrr.dev` **`A` record** → EC2 Elastic IP.

Connect via **AWS Systems Manager → Session Manager** (or SSH during setup) and run:
```bash
sudo mkdir -p /opt/ticketflow && sudo chown ubuntu:ubuntu /opt/ticketflow
git clone https://github.com/<GITHUB_OWNER>/ticketflow.git /opt/ticketflow
cd /opt/ticketflow
sudo bash scripts/ec2-bootstrap.sh
```

Create `/opt/ticketflow/.env` from `.env.example` with strong random values:
- `NODE_ENV=production`
- `HTTP_PORT=8080`
- `JWT_SECRET=$(openssl rand -hex 32)`
- `POSTGRES_PASSWORD=$(openssl rand -hex 18)`
- `STORAGE_MODE=s3`
- `S3_BUCKET=<your-bucket-name>`
- `CORS_ORIGIN=https://tickets.rajkrr.dev`
- `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (dedicated test admin credentials — never committed to Git!)

Enable reboot auto-start:
```bash
sudo cp /opt/ticketflow/systemd/ticketflow.service /etc/systemd/system/ticketflow.service
sudo systemctl daemon-reload && sudo systemctl enable ticketflow
```

## 5. Issue Let's Encrypt HTTPS Certificate (Certbot)
1. Temporarily install an HTTP proxy block for `tickets.rajkrr.dev` → `127.0.0.1:8080`.
2. Run `sudo certbot certonly --nginx -d tickets.rajkrr.dev --non-interactive --agree-tos -m <you@email>`.
3. Copy `nginx/ec2-ssl.conf` → `/etc/nginx/sites-available/ticketflow.conf`, enable symlink, `sudo nginx -t && sudo systemctl reload nginx`.

## 6. Central Logs (CloudWatch Agent) & App-Down Alert (SNS)
1. Install CloudWatch Agent and load [infra/cloudwatch/amazon-cloudwatch-agent.json](../infra/cloudwatch/amazon-cloudwatch-agent.json):
   ```bash
   wget https://amazoncloudwatch-agent.s3.amazonaws.com/ubuntu/amd64/latest/amazon-cloudwatch-agent.deb
   sudo dpkg -i amazon-cloudwatch-agent.deb
   sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
     -a fetch-config -m ec2 -s -c file:/opt/ticketflow/infra/cloudwatch/amazon-cloudwatch-agent.json
   ```
2. Add daily DB backup & per-minute health probe crons (`crontab -e`):
   ```cron
   0 2 * * * /opt/ticketflow/scripts/backup-db.sh >> /var/log/ticketflow-backup.log 2>&1
   * * * * * /opt/ticketflow/scripts/healthcheck-alarm.sh >> /var/log/ticketflow-health.log 2>&1
   ```
3. **SNS Topic + Email Subscription:** Create topic `ticketflow-alerts`, subscribe your email, confirm subscription email.
4. **CloudWatch Alarm:** Metric `TicketFlow → HealthCheckUp`, condition **Lower than `1`** for **2 consecutive 1-minute periods** (treat missing data as **breaching**!) → notify `ticketflow-alerts`.

## 7. Manual Rollback & Database Restore Verification
- **Rollback:** GitHub → **Actions → Run workflow** → pass `rollback_tag` (or leave blank to automatically revert to `.deploy-state/previous_tag`).
- **Verify backup non-destructively:** `bash scripts/verify-restore.sh backups/<file>.dump`.
- **Full restore:** `bash scripts/restore-db.sh backups/<file>.dump`.
