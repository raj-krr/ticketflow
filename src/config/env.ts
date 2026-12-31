import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  APP_VERSION: z.string().trim().min(1).default("1.0.0"),
  INSTANCE_ID: z.string().trim().min(1).default("api-local"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(1),

  JWT_SECRET: z
    .string()
    .min(24, "JWT_SECRET must be at least 24 characters")
    .default("dev-only-jwt-secret-change-in-production-0000"),
  JWT_EXPIRES_IN: z.string().trim().min(1).default("1d"),
  CORS_ORIGIN: z.string().default("http://localhost:5173,http://localhost:8080"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(180),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(25),

  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .default("postgresql://ticketflow_app:ticketflow_dev@127.0.0.1:5432/ticketflow"),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379"),
  BOOKING_QUEUE_NAME: z.string().trim().min(1).default("booking-confirmation"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  WORKER_HEARTBEAT_FILE: z.string().trim().min(1).default("/tmp/worker-heartbeat"),

  STORAGE_MODE: z.enum(["s3", "local"]).default("local"),
  LOCAL_UPLOAD_DIR: z.string().trim().min(1).default("./uploads"),
  AWS_REGION: z.string().trim().min(1).default("us-east-1"),
  S3_BUCKET: z.string().trim().optional(),
  S3_BANNER_PREFIX: z.string().trim().min(1).default("banners"),
  S3_PRESIGN_EXPIRES_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  MAX_BANNER_SIZE_MB: z.coerce.number().int().min(1).max(10).default(5),

  SEED_ADMIN_EMAIL: z.string().email().optional(),
  SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
  SEED_ADMIN_NAME: z.string().trim().min(2).default("TicketFlow Admin"),
  SEED_USER_EMAIL: z.string().email().optional(),
  SEED_USER_PASSWORD: z.string().min(8).optional(),
  SEED_USER_NAME: z.string().trim().min(2).default("Demo Attendee"),
});

export type AppEnv = z.infer<typeof envSchema>;

function loadEnv(): AppEnv {
  const normalized = {
    ...process.env,
    S3_BUCKET: process.env.S3_BUCKET?.trim() || undefined,
    SEED_ADMIN_EMAIL: process.env.SEED_ADMIN_EMAIL?.trim() || undefined,
    SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD?.trim() || undefined,
    SEED_USER_EMAIL: process.env.SEED_USER_EMAIL?.trim() || undefined,
    SEED_USER_PASSWORD: process.env.SEED_USER_PASSWORD?.trim() || undefined,
  };

  const parsed = envSchema.safeParse(normalized);
  if (!parsed.success) {
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }

  if (parsed.data.NODE_ENV === "production") {
    if (parsed.data.JWT_SECRET.includes("CHANGE_ME") || parsed.data.JWT_SECRET.includes("dev-only-jwt-secret")) {
      console.error("FATAL: Refusing to start in production with placeholder JWT_SECRET.");
      process.exit(1);
    }
    if (parsed.data.DATABASE_URL.includes("CHANGE_ME_")) {
      console.error("FATAL: Refusing to start in production with placeholder DATABASE_URL.");
      process.exit(1);
    }
    if (parsed.data.STORAGE_MODE === "s3" && !parsed.data.S3_BUCKET) {
      console.error("FATAL: S3_BUCKET must be set when STORAGE_MODE=s3.");
      process.exit(1);
    }
  }

  return parsed.data;
}

export const env: AppEnv = loadEnv();
