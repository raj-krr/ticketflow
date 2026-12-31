import type { Response } from "express";

export function sendSuccess<T>(
  res: Response,
  statusCode: number,
  message: string,
  data: T | null = null,
  meta?: Record<string, unknown>
): Response {
  const payload: Record<string, unknown> = {
    success: statusCode < 400,
    statusCode,
    message,
    data,
  };
  if (meta !== undefined) {
    payload.meta = meta;
  }
  return res.status(statusCode).json(payload);
}
