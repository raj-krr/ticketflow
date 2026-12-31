import bcrypt from "bcryptjs";
import { closeDatabase, pool, waitForDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { runMigrations } from "./migrate.js";

async function upsertUser(email: string, name: string, password: string, role: "admin" | "user"): Promise<string> {
  const existing = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    email.toLowerCase(),
  ]);
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }

  const hash = await bcrypt.hash(password, 12);
  const created = await pool.query<{ id: string }>(
    `INSERT INTO users (email, name, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [email.toLowerCase(), name, hash, role]
  );
  logger.info({ event: "seed_user_created", email: email.toLowerCase(), role }, `Seeded ${role} user`);
  return created.rows[0]!.id;
}

const SAMPLE_EVENTS = [
  {
    title: "Cloud Native & Kubernetes Summit 2027",
    description:
      "Full-day engineering summit covering zero-downtime deployments, container security, observability pipelines, and distributed systems.",
    venue: "Bangalore International Convention Centre",
    daysAhead: 21,
    totalSeats: 48,
    priceCents: 149900,
  },
  {
    title: "System Design & Concurrency Workshop",
    description:
      "Hands-on lab exploring PostgreSQL advisory locks, transactions, idempotent workers, Redis queues, and race-condition defense.",
    venue: "Hyderabad Tech Hub Auditorium",
    daysAhead: 35,
    totalSeats: 36,
    priceCents: 99900,
  },
  {
    title: "AWS DevSecOps Live Demo Night",
    description:
      "Deep dive into GitHub Actions OIDC federation, Trivy vulnerability scanning, private ECR registries, and SSM-based deployments.",
    venue: "Online Live Stage & Delhi Hub",
    daysAhead: 49,
    totalSeats: 60,
    priceCents: 49900,
  },
];

async function runSeed(): Promise<void> {
  await waitForDatabase();
  await runMigrations();

  if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) {
    logger.warn(
      { event: "seed_skipped_no_env" },
      "SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set; skipping seed."
    );
    return;
  }

  const adminId = await upsertUser(
    env.SEED_ADMIN_EMAIL,
    env.SEED_ADMIN_NAME,
    env.SEED_ADMIN_PASSWORD,
    "admin"
  );

  if (env.SEED_USER_EMAIL && env.SEED_USER_PASSWORD) {
    await upsertUser(env.SEED_USER_EMAIL, env.SEED_USER_NAME, env.SEED_USER_PASSWORD, "user");
  }

  const existingEvents = await pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM events");
  if (Number(existingEvents.rows[0]?.count ?? "0") > 0) {
    logger.info({ event: "seed_events_skipped" }, "Events already exist; skipping sample event seed");
    return;
  }

  for (const item of SAMPLE_EVENTS) {
    const eventDate = new Date(Date.now() + item.daysAhead * 24 * 60 * 60 * 1000);
    await pool.query(
      `INSERT INTO events (title, description, venue, event_date, total_seats, price_cents, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [item.title, item.description, item.venue, eventDate, item.totalSeats, item.priceCents, adminId]
    );
  }

  logger.info(
    { event: "seed_events_created", count: SAMPLE_EVENTS.length },
    "Seeded sample TicketFlow events"
  );
}

runSeed()
  .then(() => closeDatabase())
  .catch(async (err) => {
    logger.fatal({ event: "seed_failed", err }, "Seed failed");
    await closeDatabase().catch(() => undefined);
    process.exit(1);
  });
