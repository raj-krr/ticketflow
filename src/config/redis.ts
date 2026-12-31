import { Redis } from "ioredis";
import { env } from "./env.js";
import { logger } from "./logger.js";

/**
 * Shared Redis connection factory.
 * BullMQ workers/queues require `maxRetriesPerRequest: null`.
 */
export function createRedisConnection(label: string): Redis {
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    retryStrategy(times) {
      return Math.min(times * 500, 5000);
    },
  });

  client.on("connect", () => {
    logger.info({ event: "redis_connected", label }, `Redis connected (${label})`);
  });

  client.on("error", (err) => {
    logger.error({ event: "redis_error", label, err }, `Redis error (${label})`);
  });

  return client;
}

let healthRedis: Redis | null = null;

function getHealthRedis(): Redis {
  if (!healthRedis) {
    healthRedis = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2500,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    healthRedis.on("error", () => {
      // Errors are handled inside pingRedis()
    });
  }
  return healthRedis;
}

export async function pingRedis(): Promise<{ status: "up" | "down"; latencyMs: number | null }> {
  const client = getHealthRedis();
  const start = performance.now();
  try {
    if (client.status === "wait" || client.status === "close" || client.status === "end") {
      await client.connect();
    }
    const pong = await client.ping();
    if (pong !== "PONG") {
      return { status: "down", latencyMs: null };
    }
    return { status: "up", latencyMs: Number((performance.now() - start).toFixed(2)) };
  } catch (err) {
    logger.warn({ event: "redis_ping_failed", err }, "Redis readiness ping failed");
    return { status: "down", latencyMs: null };
  }
}

export async function closeHealthRedis(): Promise<void> {
  if (healthRedis) {
    await healthRedis.quit().catch(() => healthRedis?.disconnect());
    healthRedis = null;
  }
}
