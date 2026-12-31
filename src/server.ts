import type { Server } from "node:http";
import { createApp } from "./app.js";
import { closeDatabase, waitForDatabase } from "./config/db.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { closeHealthRedis } from "./config/redis.js";
import { runMigrations } from "./db/migrate.js";
import { closeBookingQueues } from "./queues/booking.queue.js";

let server: Server | null = null;
let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ event: "server_shutdown_start", signal }, "Starting graceful shutdown");

  const forceTimer = setTimeout(() => {
    logger.fatal({ event: "server_shutdown_timeout" }, "Forced shutdown after timeout");
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  try {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server?.close((err) => (err ? reject(err) : resolve()));
      });
    }
    await Promise.allSettled([closeBookingQueues(), closeHealthRedis(), closeDatabase()]);
    clearTimeout(forceTimer);
    logger.info({ event: "server_shutdown_complete" }, "Graceful shutdown complete");
    process.exit(exitCode);
  } catch (err) {
    logger.error({ event: "server_shutdown_error", err }, "Shutdown error");
    clearTimeout(forceTimer);
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT", 0));
process.on("SIGTERM", () => void shutdown("SIGTERM", 0));
process.on("unhandledRejection", (reason) => {
  logger.fatal({ event: "unhandled_rejection", err: reason }, "Unhandled promise rejection");
  void shutdown("unhandledRejection", 1);
});
process.on("uncaughtException", (err) => {
  logger.fatal({ event: "uncaught_exception", err }, "Uncaught exception");
  void shutdown("uncaughtException", 1);
});

async function bootstrap(): Promise<void> {
  await waitForDatabase();
  await runMigrations();

  const app = createApp();
  server = app.listen(env.PORT, "0.0.0.0", () => {
    logger.info(
      { event: "server_started", port: env.PORT, instanceId: env.INSTANCE_ID, version: env.APP_VERSION },
      `TicketFlow API (${env.INSTANCE_ID}) listening on port ${env.PORT}`
    );
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    logger.fatal({ event: "http_server_error", err }, "HTTP server error");
    process.exit(1);
  });
}

bootstrap().catch((err) => {
  logger.fatal({ event: "bootstrap_failed", err }, "Failed to start TicketFlow API");
  process.exit(1);
});
