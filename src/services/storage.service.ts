import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

let s3Client: S3Client | null = null;

function getS3Client(): S3Client {
  if (!s3Client) {
    // Uses default AWS credential chain (EC2 IAM Role / IMDSv2) — zero static keys.
    s3Client = new S3Client({ region: env.AWS_REGION });
  }
  return s3Client;
}

function verifyMagicBytes(buffer: Buffer, mimetype: string): boolean {
  if (buffer.length < 12) return false;
  if (mimetype === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimetype === "image/png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimetype === "image/webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

export async function uploadEventBanner(file: Express.Multer.File): Promise<{
  key: string;
  contentType: string;
}> {
  const ext = MIME_TO_EXT[file.mimetype];
  if (!ext || !verifyMagicBytes(file.buffer, file.mimetype)) {
    throw new ApiError(400, "Uploaded file content is not a valid JPEG, PNG, or WebP image.", {
      code: "INVALID_IMAGE_CONTENT",
    });
  }

  const filename = `${randomUUID()}.${ext}`;

  if (env.STORAGE_MODE === "s3") {
    if (!env.S3_BUCKET) {
      throw new ApiError(500, "S3 storage is misconfigured: S3_BUCKET missing.");
    }
    const key = `${env.S3_BANNER_PREFIX}/${filename}`;
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
        ServerSideEncryption: "AES256",
        CacheControl: "private, max-age=3600",
      })
    );
    return { key, contentType: file.mimetype };
  }

  // Local fallback storage for offline dev/Docker Compose without AWS credentials
  await mkdir(env.LOCAL_UPLOAD_DIR, { recursive: true });
  const targetPath = path.join(env.LOCAL_UPLOAD_DIR, filename);
  await writeFile(targetPath, file.buffer);
  return { key: `local:${filename}`, contentType: file.mimetype };
}

export async function resolveBannerUrl(eventId: string, bannerKey: string | null): Promise<string | null> {
  if (!bannerKey) return null;

  if (bannerKey.startsWith("local:")) {
    return `/api/v1/events/${eventId}/banner`;
  }

  if (env.STORAGE_MODE === "s3" && env.S3_BUCKET) {
    const command = new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: bannerKey,
    });
    return getSignedUrl(getS3Client(), command, {
      expiresIn: env.S3_PRESIGN_EXPIRES_SECONDS,
    });
  }

  return null;
}

export async function readLocalBanner(bannerKey: string): Promise<Buffer> {
  if (!bannerKey.startsWith("local:")) {
    throw new ApiError(404, "Banner is not stored locally.");
  }
  const filename = path.basename(bannerKey.slice("local:".length));
  const fullPath = path.join(env.LOCAL_UPLOAD_DIR, filename);
  try {
    return await readFile(fullPath);
  } catch {
    throw new ApiError(404, "Banner file not found.", { code: "BANNER_NOT_FOUND" });
  }
}
