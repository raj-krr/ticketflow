import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { env } from "../config/env.js";
import { createRedisConnection } from "../config/redis.js";
import type { BookingJobData } from "../types/domain.js";

let queueConnection: Redis | null = null;
let dlqConnection: Redis | null = null;
let bookingQueue: Queue<BookingJobData> | null = null;
let bookingDlq: Queue<BookingJobData & { failedReason: string; failedAt: string }> | null = null;

export function getBookingQueue(): Queue<BookingJobData> {
  if (!bookingQueue) {
    queueConnection = createRedisConnection("booking-queue");
    bookingQueue = new Queue<BookingJobData>(env.BOOKING_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 2000,
        },
        removeOnComplete: { age: 3600, count: 500 },
        removeOnFail: { age: 86400, count: 500 },
      },
    });
  }
  return bookingQueue;
}

export function getBookingDlq(): Queue<BookingJobData & { failedReason: string; failedAt: string }> {
  if (!bookingDlq) {
    dlqConnection = createRedisConnection("booking-dlq");
    bookingDlq = new Queue(`${env.BOOKING_QUEUE_NAME}-dlq`, {
      connection: dlqConnection,
      defaultJobOptions: {
        removeOnComplete: false,
        removeOnFail: false,
      },
    });
  }
  return bookingDlq;
}

export async function enqueueBookingConfirmation(data: BookingJobData): Promise<string> {
  const queue = getBookingQueue();
  // Use bookingId as deterministic jobId for idempotent enqueueing.
  const job = await queue.add("send-confirmation", data, { jobId: data.bookingId });
  return job.id ?? data.bookingId;
}

export async function closeBookingQueues(): Promise<void> {
  if (bookingQueue) {
    await bookingQueue.close().catch(() => undefined);
    bookingQueue = null;
  }
  if (bookingDlq) {
    await bookingDlq.close().catch(() => undefined);
    bookingDlq = null;
  }
  if (queueConnection) {
    await queueConnection.quit().catch(() => queueConnection?.disconnect());
    queueConnection = null;
  }
  if (dlqConnection) {
    await dlqConnection.quit().catch(() => dlqConnection?.disconnect());
    dlqConnection = null;
  }
}
