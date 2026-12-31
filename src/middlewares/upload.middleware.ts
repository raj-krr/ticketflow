import type { NextFunction, Request, RequestHandler, Response } from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_BANNER_SIZE_MB * 1024 * 1024,
    files: 1,
  },
  fileFilter(_req, file, callback) {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      callback(
        new ApiError(400, "Banner must be a JPEG, PNG, or WebP image.", {
          code: "INVALID_IMAGE_TYPE",
        })
      );
      return;
    }
    callback(null, true);
  },
});

export const uploadBannerMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  upload.single("banner")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        next(
          new ApiError(413, `Banner image must be ${env.MAX_BANNER_SIZE_MB} MB or smaller.`, {
            code: "FILE_TOO_LARGE",
          })
        );
        return;
      }
      next(new ApiError(400, err.message, { code: "UPLOAD_ERROR" }));
      return;
    }
    next(err);
  });
};
