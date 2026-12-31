import type { NextFunction, Request, RequestHandler, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import type { JwtPayload, UserRole } from "../types/domain.js";
import { ApiError } from "../utils/ApiError.js";

export const authenticate: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    next(new ApiError(401, "Authentication required. Provide Bearer JWT token.", { code: "AUTH_REQUIRED" }));
    return;
  }

  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    next(new ApiError(401, "Authentication token is empty.", { code: "AUTH_REQUIRED" }));
    return;
  }

  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
    };
    next();
  } catch {
    next(new ApiError(401, "Invalid or expired authentication token.", { code: "INVALID_TOKEN" }));
  }
};

export function authorize(...roles: UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new ApiError(401, "Authentication required.", { code: "AUTH_REQUIRED" }));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(
        new ApiError(403, "You do not have permission to perform this action.", {
          code: "FORBIDDEN",
        })
      );
      return;
    }
    next();
  };
}
