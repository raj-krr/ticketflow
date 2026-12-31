import cors, { type CorsOptions } from "cors";
import express, { type Express } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { env } from "./config/env.js";
import { globalErrorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import { requestLogger } from "./middlewares/requestLogger.middleware.js";
import { rootRouter } from "./routes/index.js";
import { ApiError } from "./utils/ApiError.js";

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

function buildCorsOptions(): CorsOptions {
  const allowed = new Set(env.CORS_ORIGIN.split(",").map(normalizeOrigin).filter(Boolean));
  return {
    origin(origin, callback) {
      if (!origin || allowed.has(normalizeOrigin(origin))) {
        callback(null, true);
        return;
      }
      callback(new ApiError(403, `Origin '${origin}' is not allowed by CORS policy.`));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
    exposedHeaders: ["X-Request-Id", "X-Instance-Id", "X-App-Version"],
    credentials: true,
  };
}

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );
  app.use(cors(buildCorsOptions()));
  app.use(requestLogger);

  const apiLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: (req) => req.path === "/health" || req.path === "/ready",
    handler: (_req, _res, next) => {
      next(new ApiError(429, "Too many requests from this IP. Please retry later."));
    },
  });

  app.use(apiLimiter);
  app.use(express.json({ limit: "64kb" }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));

  app.use(rootRouter);
  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}
