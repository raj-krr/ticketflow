import { pingDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { pingRedis } from "../config/redis.js";
import { sendSuccess } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

export const getLiveness = asyncHandler(async (_req, res) => {
  sendSuccess(res, 200, "Service is alive", {
    status: "ok",
    service: "ticketflow-api",
    instanceId: env.INSTANCE_ID,
    version: env.APP_VERSION,
    environment: env.NODE_ENV,
    uptimeSeconds: Number(process.uptime().toFixed(2)),
    timestamp: new Date().toISOString(),
  });
});

export const getReadiness = asyncHandler(async (_req, res) => {
  const [database, redis] = await Promise.all([pingDatabase(), pingRedis()]);
  const mem = process.memoryUsage();
  const isReady = database.status === "up" && redis.status === "up";

  sendSuccess(
    res,
    isReady ? 200 : 503,
    isReady ? "Service is ready" : "Service is degraded",
    {
      status: isReady ? "healthy" : "degraded",
      service: "ticketflow-api",
      instanceId: env.INSTANCE_ID,
      version: env.APP_VERSION,
      environment: env.NODE_ENV,
      uptimeSeconds: Number(process.uptime().toFixed(2)),
      timestamp: new Date().toISOString(),
      checks: {
        database,
        redis,
        memory: {
          rssMb: toMb(mem.rss),
          heapUsedMb: toMb(mem.heapUsed),
        },
      },
    }
  );
});
