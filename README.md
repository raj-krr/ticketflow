# TicketFlow — Production Ticket Booking API & DevOps Stack

A production-deployed **Node.js + Express + TypeScript + PostgreSQL + Redis (BullMQ)** Ticket Booking REST API with a compact **React + Vite SPA** served same-origin through **Nginx**, running inside a hardened **6-service Docker Compose** stack on AWS EC2 with **GitHub OIDC**, **Trivy vulnerability scanning**, **Amazon ECR**, **AWS SSM zero-SSH rolling deployments**, **S3 backups**, and **CloudWatch Logs & SNS downtime alerting**.

- **Live App & API:** `https://tickets.rajkrr.dev`
- **Liveness Probe:** `https://tickets.rajkrr.dev/health`
- **Readiness Probe (DB + Redis):** `https://tickets.rajkrr.dev/ready`

## System Architecture

```mermaid
flowchart TB
    Client["Browser / Postman (HTTPS :443)"]

    subgraph EC2["AWS EC2 Ubuntu (t3.micro) · SG: 80, 443 (Port 22 Closed via SSM)"]
        direction TB
        HostNginx["Host Nginx (Let's Encrypt TLS + HSTS + Rate Limit)"]

        subgraph Docker["Docker Compose Stack (6 Services · restart: unless-stopped)"]
            direction LR
            WebNginx["nginx (ticketflow-web · React SPA + LB)"]
            subgraph ApiPool["Load-Balanced API Pool (ticketflow-api · Non-root)"]
                direction TB
                Api1["api-1 (:5000)"]
                Api2["api-2 (:5000)"]
            end
            Worker["worker (BullMQ Consumer + DLQ)"]
            Redis[("redis:7-alpine (Internal Only · AOF · noeviction)")]
            Postgres[("postgres:16-alpine (Internal Only · Seat Lock Index)")]
        end

        Cron["EC2 Cron: Daily pg_dump (02:00 UTC) & 1-min Health Probe"]
    end

    subgraph AWS["AWS Managed Services (IAM Role / IMDSv2 · Zero Static Keys)"]
        direction TB
        S3[("Amazon S3 (Private · AES-256 · banners/ + db-backups/)")]
        CW["CloudWatch Logs & HealthCheckUp Alarm"]
        SNS["SNS Email Alert (App Down)"]
        ECR["Amazon ECR (Private · Lifecycle: Last 5 Images)"]
    end

    Client -->|"TLS (tickets.rajkrr.dev)"| HostNginx
    HostNginx --> WebNginx
    WebNginx --> Api1
    WebNginx --> Api2
    Api1 --> Postgres
    Api2 --> Postgres
    Api1 --> Redis
    Api2 --> Redis
    Redis --> Worker
    Worker --> Postgres
    Api1 -.->|"Presigned URLs"| S3
    Cron -.-> S3
    Cron -.-> CW
    CW --> SNS
    ECR -.-> ApiPool
```

## CI/CD Pipeline (Zero-Downtime Rolling Deploy + Auto-Rollback)

```mermaid
flowchart LR
    Push["Push to main"] --> Tests["CI: Typecheck · Build · Unit + 25x Concurrency Test · SPA Build"]
    Tests -->|"Pass"| Build["Build api & web Images (Multi-Stage)"]
    Build --> Trivy["Trivy Scan (Fail on Fixable HIGH/CRITICAL)"]
    Trivy -->|"Clean"| OIDC["AWS OIDC Auth (Zero Static Keys)"]
    OIDC --> ECR["Push SHA Tag to Amazon ECR"]
    ECR --> SSM["AWS SSM Run Command (Zero SSH Keys)"]
    SSM --> Roll1["Roll api-1 (api-2 Serves Live)"]
    Roll1 -->|"Healthy"| Roll2["Roll api-2 (api-1 Serves Live)"]
    Roll2 -->|"Healthy"| Roll3["Roll worker & nginx + SPA"]
    Roll1 -->|"Fail"| RB["Auto-Rollback All to previous_tag"]
    Roll2 -->|"Fail"| RB
    Roll3 -->|"Fail"| RB
```

---

## Core Engineering Highlights

- **Double-Booking Prevention (Engine-Level Guarantee):** `bookings` enforces a **PostgreSQL partial unique index** (`uniq_active_event_seat` on `(event_id, seat_number) WHERE status IN ('PENDING', 'CONFIRMED')`) combined with `SELECT ... FOR SHARE` transactions. Even 25+ concurrent requests racing across `api-1` and `api-2` yield exactly **1 × `201 Created`** and **24 × `409 SEAT_ALREADY_BOOKED`**. Cancelling immediately frees the seat while preserving audit history.
- **Async Confirmation Queue (Redis + BullMQ):** Bookings commit as `PENDING`, then enqueue an idempotent BullMQ job (`jobId = booking.id`). A dedicated `worker` container transitions `PENDING → CONFIRMED`, retries with exponential backoff, pushes poison messages to a dead-letter queue (`booking-confirmation-dlq`), runs a periodic reconciliation sweep for orphaned `PENDING` rows, and writes a heartbeat file verified by Docker `HEALTHCHECK`.
- **Same-Origin React SPA + Concurrency Demo:** Built into the slim `ticketflow-web` Nginx image (`0` extra containers, `0` CORS issues). Includes an interactive seat map with real-time `PENDING → CONFIRMED` polling, a **`Served by: api-1 | api-2`** load-balancer badge (`X-Instance-Id`), a **10× Parallel Concurrency Race Test** button, and an Admin event creation console with S3 banner upload.
- **Zero Static AWS Keys & Zero SSH Keys:** GitHub Actions authenticates via **AWS OIDC**, pushes to private **Amazon ECR**, and deploys via **AWS SSM Run Command**. EC2 uses **IMDSv2 IAM Role** (`TicketFlowEC2Role`) for ECR pulls, S3 banners/backups, and CloudWatch logs/metrics.
- **Security Hardening:** Multi-stage `node:20-alpine` non-root containers, `read_only: true` root filesystem, `no-new-privileges`, `db` & `redis` isolated on `internal: true` Docker network, magic-byte validation on image uploads, Helmet, CORS allowlist, per-route rate limiting (stricter on `/auth`), Zod validation, and Pino JSON secret redaction.

---

## Quick Start (Local Docker Compose)

```bash
cp .env.example .env
# Set strong values for JWT_SECRET, POSTGRES_PASSWORD, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD

docker compose up -d --build --wait
docker compose ps

# Seed demo admin + sample events (reads SEED_* from .env)
docker exec ticketflow-api-1 node dist/db/seed.js
```

Open **`http://localhost:8080`** for the React SPA, or import [postman/TicketFlow.postman_collection.json](postman/TicketFlow.postman_collection.json) with `baseUrl = http://localhost:8080`.

### Run Automated Tests

```bash
npm install
npm run typecheck
npm run build
npm run test:unit

# Full suite including live 25-way parallel PostgreSQL concurrency test:
TEST_DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/ticketflow npm test
```

---

## REST API Endpoints

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Liveness probe (`200 ok`, includes `instanceId` & `version`) |
| `GET` | `/ready` | Public | Readiness probe (`200` / `503` — checks both PostgreSQL & Redis) |
| `POST` | `/api/v1/auth/register` | Public | Register account (always assigns `user` role) |
| `POST` | `/api/v1/auth/login` | Public | Authenticate and receive Bearer JWT |
| `GET` | `/api/v1/auth/me` | JWT | Current authenticated user profile |
| `GET` | `/api/v1/events` | Public | Paginated events with live seat counts & presigned S3 banners |
| `GET` | `/api/v1/events/:id/seats` | Optional JWT | Full seat availability map (`AVAILABLE`/`PENDING`/`CONFIRMED`) |
| `POST` | `/api/v1/events` | **Admin** | Create event with optional multipart `banner` image (S3) |
| `POST` | `/api/v1/bookings` | JWT | Concurrency-safe seat reservation (`201 PENDING` or `409 Conflict`) |
| `GET` | `/api/v1/bookings/me` | JWT | Current user's bookings & confirmation codes |
| `GET` | `/api/v1/bookings` | **Admin** | View all bookings across users |
| `POST` / `DELETE` | `/api/v1/bookings/:id/cancel` | Owner / Admin | Cancel booking and release seat atomically |

---

## Production Deployment, Rollback & Restore

Full AWS Free Tier instructions (ECR lifecycle, private S3 bucket, IAM OIDC + EC2 policies, EC2 bootstrap, Certbot TLS, CloudWatch Agent, SNS email alert) live in [docs/aws-deployment-runbook.md](docs/aws-deployment-runbook.md).

### Rollback Procedure
- **Automatic:** `scripts/deploy-rolling.sh` rolls `api-1 → api-2 → worker → nginx`. If any container or public `/ready` check fails, all services automatically revert to `.deploy-state/previous_tag`.
- **Manual:** GitHub → **Actions → Run workflow** → enter `rollback_tag` (e.g. `sha-abc123def456`), or leave blank to roll back directly to `.deploy-state/previous_tag`.

### Database Backup & Tested Restore
```bash
# Create compressed pg_dump and upload AES-256 encrypted copy to S3
bash scripts/backup-db.sh

# Non-destructive restore verification (restores into a temporary DB, checks counts & unique index, cleans up)
bash scripts/verify-restore.sh backups/<archive>.dump

# Full destructive restore into production DB (use only for disaster recovery)
bash scripts/restore-db.sh backups/<archive>.dump
```

---

## Repository Structure

```text
ticketflow/
├── .github/workflows/ci-cd.yml     # Tests, concurrency race, Trivy scan, OIDC, ECR, SSM rolling deploy
├── docs/aws-deployment-runbook.md  # Step-by-step AWS production setup guide
├── frontend/                       # React + Vite + TypeScript SPA (seat map, race test, admin console)
├── infra/
│   ├── cloudwatch/                 # CloudWatch Agent config JSON
│   ├── iam/                        # Least-privilege OIDC trust/permissions & EC2 role policy templates
│   └── ecr-lifecycle-policy.json   # Retain last 5 images (ECR Free Tier safe)
├── nginx/                          # Container LB/SPA config + EC2 Certbot TLS template
├── postman/                        # Importable Postman collection
├── scripts/                        # deploy-rolling, ssm-deploy, backup/restore/verify, healthcheck-alarm, ec2-bootstrap
├── src/
│   ├── config/                     # Zod env, Pino logger, Postgres pool, Redis client
│   ├── controllers/                # HTTP handlers
│   ├── db/                         # SQL migrations (advisory lock) & env-driven seed script
│   ├── middlewares/                # JWT/RBAC, Zod validator, multer upload, request logger, global error
│   ├── queues/                     # BullMQ confirmation queue & DLQ
│   ├── routes/                     # Versioned /api/v1 router
│   ├── services/                   # Auth, events, S3 storage (presigned URLs), transactional booking
│   ├── types/                      # Domain types & Express augmentation
│   ├── utils/                      # ApiError, ApiResponse, asyncHandler
│   ├── validators/                 # Strict Zod schemas
│   ├── app.ts                      # Express app factory
│   ├── server.ts                   # Graceful API server bootstrap
│   └── worker.ts                   # Dedicated BullMQ worker with heartbeat & reconciliation
├── systemd/ticketflow.service      # Auto-start Compose stack after EC2 reboot
├── tests/                          # Unit/HTTP tests + 25-way parallel Postgres concurrency test
├── Dockerfile                      # Multi-stage targets: `api` (non-root) & `web` (Nginx + SPA)
└── docker-compose.yml              # 6 services: db, redis, api-1, api-2, worker, nginx
```

---

## Known Limitations & What Could Not Be Finished (Within 24h Scope)

- **Single EC2 host:** Keeping all 6 containers on one `t3.micro` instance fits AWS Free Tier, but the host itself remains a single point of failure compared with ECS Fargate + Multi-AZ RDS + ElastiCache.
- **No temporary seat hold TTL timer:** Active bookings stay in `PENDING` until the worker confirms (or user cancels); adding a 10-minute checkout hold expiry before payment integration would be the next step.
- **No real email/payment gateway:** The BullMQ worker simulates email receipt delivery via structured logs rather than sending through Amazon SES or collecting payment via Stripe/Razorpay.
- **Single-node Redis without Sentinel/Cluster:** Acceptable for this scale with AOF persistence enabled, though Multi-AZ managed Redis would be used in high-availability production.
- **No CDN/WAF in front of EC2:** Static SPA assets and presigned S3 banners are served directly; placing CloudFront + AWS WAF in front would improve global caching and DDoS/bot protection.
- **Database schema migrations:** Rolling updates assume backward-compatible migrations (expand/contract pattern); destructive column drops during a rollback would require multi-phase migrations.
