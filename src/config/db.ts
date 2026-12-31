import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { env } from "./env.js";
import { logger } from "./logger.js";

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.PG_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on("error", (err) => {
  logger.error({ event: "pg_pool_error", err }, "Unexpected PostgreSQL idle client error");
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function pingDatabase(): Promise<{ status: "up" | "down"; latencyMs: number | null }> {
  const start = performance.now();
  try {
    await pool.query("SELECT 1");
    return { status: "up", latencyMs: Number((performance.now() - start).toFixed(2)) };
  } catch (err) {
    logger.error({ event: "pg_ping_failed", err }, "PostgreSQL readiness ping failed");
    return { status: "down", latencyMs: null };
  }
}

export async function waitForDatabase(maxAttempts = 15, delayMs = 2000): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await pool.query("SELECT 1");
      logger.info({ event: "pg_connected", attempt }, "PostgreSQL connection established");
      return;
    } catch (err) {
      lastError = err;
      logger.warn(
        { event: "pg_connect_retry", attempt, maxAttempts, delayMs },
        "PostgreSQL not ready yet; retrying"
      );
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

export async function closeDatabase(): Promise<void> {
  await pool.end();
}
