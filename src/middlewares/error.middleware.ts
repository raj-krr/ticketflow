import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/ApiError.js";

interface PgLikeError {
  code?: string;
  constraint?: string;
  type?: string;
  stack?: string;
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(
    new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`, {
      code: "ROUTE_NOT_FOUND",
    })
  );
};

export function normalizeError(err: unknown): ApiError {
  if (err instanceof ApiError) {
    return err;
  }

  if (err instanceof ZodError) {
    return new ApiError(400, "Request validation failed", {
      code: "VALIDATION_ERROR",
      details: err.issues.map((issue) => ({
        field: issue.path.join(".") || "request",
        message: issue.message,
      })),
    });
  }

  const candidate = err as PgLikeError | undefined;

  if (candidate?.type === "entity.parse.failed" || err instanceof SyntaxError) {
    return new ApiError(400, "Malformed JSON payload in request body", { code: "MALFORMED_JSON" });
  }

  if (candidate?.type === "entity.too.large") {
    return new ApiError(413, "Request payload exceeds maximum allowed size", {
      code: "PAYLOAD_TOO_LARGE",
    });
  }

  // PostgreSQL error codes
  if (candidate?.code === "23505") {
    if (candidate.constraint === "uniq_active_event_seat") {
      return new ApiError(409, "This seat is already booked. Please choose another seat.", {
        code: "SEAT_ALREADY_BOOKED",
      });
    }
    return new ApiError(409, "A record with that unique value already exists.", {
      code: "DUPLICATE_RESOURCE",
    });
  }

  if (candidate?.code === "22P02") {
    return new ApiError(400, "Invalid identifier or value syntax.", { code: "INVALID_SYNTAX" });
  }

  if (candidate?.code === "23503") {
    return new ApiError(400, "Referenced resource does not exist.", { code: "FOREIGN_KEY_ERROR" });
  }

  return new ApiError(500, "An unexpected internal server error occurred.", {
    code: "INTERNAL_SERVER_ERROR",
  });
}

export const globalErrorHandler: ErrorRequestHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const normalized = normalizeError(err);

  if (normalized.statusCode >= 500) {
    logger.error(
      {
        event: "unhandled_api_error",
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
        code: normalized.code,
        err,
      },
      normalized.message
    );
  }

  const payload: Record<string, unknown> = {
    success: false,
    statusCode: normalized.statusCode,
    code: normalized.code,
    message: normalized.message,
    requestId: req.requestId ?? null,
    instanceId: env.INSTANCE_ID,
  };

  if (normalized.details !== undefined) {
    payload.details = normalized.details;
  }

  const stack = (err as { stack?: string } | undefined)?.stack;
  if (env.NODE_ENV === "development" && stack && normalized.statusCode >= 500) {
    payload.stack = stack;
  }

  res.status(normalized.statusCode).json(payload);
};
