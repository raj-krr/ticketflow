import { writeFile } from "node:fs/promises";
import { Worker, type Job } from "bullmq";
import { closeDatabase, query, waitForDatabase } from "./config/db.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { createRedisConnection } from "./config/redis.js";
import { runMigrations } from "./db/migrate.js";
import {
  closeBookingQueues,
  enqueueBookingConfirmation,
  getBookingDlq,
} from "./queues/booking.queue.js";
import type { BookingJobData } from "./types/domain.js";

let worker: Worker<BookingJobData> | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let reconcileTimer: NodeJS.Timeout | null = null;
let shuttingDown = false;

async function writeHeartbeat(): Promise<void> {
  await writeFile(env.WORKER_HEARTBEAT_FILE, String(Date.now()), "utf8").catch(() => undefined);
}

/**
 * Picks up any PENDING booking that failed to enqueue during a transient Redis blip.
 */
async function reconcilePendingBookings(): Promise<void> {
  try {
    const stale = await query<{
      id: string;
      event_id: string;
      event_title: string;
      user_id: string;
      user_email: string;
      user_name: string;
      seat_number: number;
      confirmation_code: string;
    }>(
      `SELECT b.id, b.event_id, e.title AS event_title, b.user_id,
              u.email AS user_email, u.name AS user_name,
              b.seat_number, b.confirmation_code
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       JOIN users u ON u.id = b.user_id
       WHERE b.status = 'PENDING'
         AND b.queue_job_id IS NULL
         AND b.created_at < NOW() - INTERVAL '15 seconds'
       LIMIT 20`
    );

    for (const row of stale.rows) {
      const jobId = await enqueueBookingConfirmation({
        bookingId: row.id,
        eventId: row.event_id,
        eventTitle: row.event_title,
        userId: row.user_id,
        userEmail: row.user_email,
        userName: row.user_name,
        seatNumber: row.seat_number,
        confirmationCode: row.confirmation_code,
      });
      await query("UPDATE bookings SET queue_job_id = $1 WHERE id = $2", [jobId, row.id]);
      logger.info({ event: "booking_reconciled", bookingId: row.id }, "Re-enqueued orphaned PENDING booking");
    }
  } catch (err) {
    logger.warn({ event: "reconcile_error", err }, "Reconciliation sweep encountered an error");
  }
}

async function processBookingConfirmation(job: Job<BookingJobData>): Promise<void> {
  const { bookingId, eventTitle, seatNumber, confirmationCode, userEmail } = job.data;

  // Short simulated confirmation dispatch delay so async PENDING -> CONFIRMED transition is observable
  await new Promise((resolve) => setTimeout(resolve, 600));

  // Idempotent state transition: only confirms rows still in PENDING state
  // (never overwrites a booking that was cancelled while queued).
  const updated = await query<{ id: string; status: string }>(
    `UPDATE bookings
     SET status = 'CONFIRMED',
         confirmation_sent_at = COALESCE(confirmation_sent_at, NOW()),
         updated_at = NOW()
     WHERE id = $1 AND status = 'PENDING'
     RETURNING id, status`,
    [bookingId]
  );

  if (!updated.rowCount) {
    logger.info(
      { event: "booking_job_skipped", bookingId, jobId: job.id },
      "Booking already confirmed or cancelled; skipping duplicate job safely"
    );
    return;
  }

  const maskedEmail = userEmail.replace(/(^.).*(@.*$)/, "$1***$2");
  logger.info(
    {
      event: "booking_confirmed",
      bookingId,
      confirmationCode,
      eventTitle,
      seatNumber,
      recipient: maskedEmail,
      jobId: job.id,
    },
    `Booking confirmation processed for seat ${seatNumber} (${confirmationCode})`
  );
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ event: "worker_shutdown_start", signal }, "Gracefully stopping BullMQ worker");
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (reconcileTimer) clearInterval(reconcileTimer);

  try {
    if (worker) {
      await worker.close();
    }
    await Promise.allSettled([closeBookingQueues(), closeDatabase()]);
    logger.info({ event: "worker_shutdown_complete" }, "Worker stopped cleanly");
    process.exit(0);
  } catch (err) {
    logger.error({ event: "worker_shutdown_error", err }, "Worker shutdown error");
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

async function startWorker(): Promise<void> {
  await waitForDatabase();
  await runMigrations();

  const connection = createRedisConnection("booking-worker");
  worker = new Worker<BookingJobData>(env.BOOKING_QUEUE_NAME, processBookingConfirmation, {
    connection,
    concurrency: env.WORKER_CONCURRENCY,
  });

  worker.on("ready", () => {
    logger.info(
      { event: "worker_ready", queue: env.BOOKING_QUEUE_NAME, concurrency: env.WORKER_CONCURRENCY },
      "BullMQ booking confirmation worker is ready"
    );
  });

  worker.on("failed", (job, err) => {
    if (!job) return;
    logger.error(
      { event: "booking_job_failed", jobId: job.id, attemptsMade: job.attemptsMade, err },
      "Booking confirmation job failed"
    );

    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade >= maxAttempts) {
      void getBookingDlq()
        .add("dead-letter", {
          ...job.data,
          failedReason: err.message,
          failedAt: new Date().toISOString(),
        })
        .then(() =>
          query("UPDATE bookings SET failure_reason = $1 WHERE id = $2", [
            err.message.slice(0, 300),
            job.data.bookingId,
          ])
        )
        .catch((dlqErr) => logger.error({ event: "dlq_push_failed", err: dlqErr }));
    }
  });

  await writeHeartbeat();
  heartbeatTimer = setInterval(() => void writeHeartbeat(), 10_000);
  reconcileTimer = setInterval(() => void reconcilePendingBookings(), 30_000);
}

startWorker().catch(async (err) => {
  logger.fatal({ event: "worker_bootstrap_failed", err }, "Failed to start BullMQ worker");
  await closeDatabase().catch(() => undefined);
  process.exit(1);
});
