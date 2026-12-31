import pino from "pino";
import { env } from "./env.js";

/**
 * Structured JSON logger suitable for Docker stdout -> CloudWatch Logs.
 * Automatically redacts credentials, JWTs, cookies, and DB connection strings.
 */
export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  base: {
    service: "ticketflow-api",
    instanceId: env.INSTANCE_ID,
    environment: env.NODE_ENV,
    version: env.APP_VERSION,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "body.password",
      "password",
      "token",
      "jwtSecret",
      "databaseUrl",
    ],
    censor: "[REDACTED]",
  },
});
