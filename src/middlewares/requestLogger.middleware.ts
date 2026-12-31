import { randomUUID } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

export const requestLogger: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const incomingId = req.headers["x-request-id"];
  const safeId =
    typeof incomingId === "string" && /^[a-zA-Z0-9._-]{8,64}$/.test(incomingId)
      ? incomingId
      : randomUUID();

  req.requestId = safeId;
  res.setHeader("X-Request-Id", safeId);
  res.setHeader("X-Instance-Id", env.INSTANCE_ID);
  res.setHeader("X-App-Version", env.APP_VERSION);

  const startedAt = performance.now();

  res.on("finish", () => {
    const durationMs = Number((performance.now() - startedAt).toFixed(2));
    const level = res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info";
    logger[level](
      {
        event: "http_request",
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs,
        ip: req.ip,
        userId: req.user?.id,
      },
      `${req.method} ${req.originalUrl} ${res.statusCode} (${durationMs}ms)`
    );
  });

  next();
};
