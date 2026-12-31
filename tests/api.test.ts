import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { ZodError, z } from "zod";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.JWT_SECRET = "test-jwt-secret-key-at-least-32-chars-long";
process.env.INSTANCE_ID = "api-test-1";
process.env.APP_VERSION = "sha-test123";
process.env.DATABASE_URL = "postgresql://nobody:nopass@127.0.0.1:59999/none";
process.env.REDIS_URL = "redis://127.0.0.1:59998";

const { createApp } = await import("../src/app.js");
const { authenticate, authorize } = await import("../src/middlewares/auth.middleware.js");
const { normalizeError } = await import("../src/middlewares/error.middleware.js");
const { ApiError } = await import("../src/utils/ApiError.js");
const {
  createBookingBodySchema,
  createEventBodySchema,
  loginBodySchema,
  registerBodySchema,
} = await import("../src/validators/schemas.js");

async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const app = createApp();
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    const address = server.address() as AddressInfo;
    return await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test("normalizeError maps Postgres unique seat violation to 409 SEAT_ALREADY_BOOKED", () => {
  const seatConflict = normalizeError({
    code: "23505",
    constraint: "uniq_active_event_seat",
  });
  assert.equal(seatConflict.statusCode, 409);
  assert.equal(seatConflict.code, "SEAT_ALREADY_BOOKED");

  const dup = normalizeError({ code: "23505", constraint: "users_email_key" });
  assert.equal(dup.statusCode, 409);
  assert.equal(dup.code, "DUPLICATE_RESOURCE");

  const invalidUuid = normalizeError({ code: "22P02" });
  assert.equal(invalidUuid.statusCode, 400);

  const fk = normalizeError({ code: "23503" });
  assert.equal(fk.statusCode, 400);

  const parsed = z.object({ seatNumber: z.number() }).safeParse({ seatNumber: "x" });
  assert.equal(parsed.success, false);
  const zodErr = normalizeError(parsed.error as ZodError);
  assert.equal(zodErr.statusCode, 400);
  assert.equal(zodErr.code, "VALIDATION_ERROR");

  const generic = normalizeError(new Error("secret database password leak"));
  assert.equal(generic.statusCode, 500);
  assert.ok(!generic.message.includes("secret"));
});

test("authenticate and authorize enforce JWT verification and RBAC roles", () => {
  let missingErr: unknown;
  authenticate({ headers: {} } as Request, {} as Response, (err?: unknown) => {
    missingErr = err;
  });
  assert.ok(missingErr instanceof ApiError);
  assert.equal((missingErr as ApiError).statusCode, 401);

  const userToken = jwt.sign(
    { sub: "user-1", email: "u@test.com", name: "User One", role: "user" },
    process.env.JWT_SECRET!
  );
  const req = { headers: { authorization: `Bearer ${userToken}` } } as Request;
  let authErr: unknown = "unset";
  authenticate(req, {} as Response, (err?: unknown) => {
    authErr = err;
  });
  assert.equal(authErr, undefined);
  assert.equal(req.user?.role, "user");

  let rbacErr: unknown;
  authorize("admin")(req, {} as Response, (err?: unknown) => {
    rbacErr = err;
  });
  assert.ok(rbacErr instanceof ApiError);
  assert.equal((rbacErr as ApiError).statusCode, 403);

  let okErr: unknown = "unset";
  authorize("user", "admin")(req, {} as Response, (err?: unknown) => {
    okErr = err;
  });
  assert.equal(okErr, undefined);
});

test("Zod schemas validate auth, events, and bookings strictly", () => {
  assert.equal(
    registerBodySchema.safeParse({ name: "Raj", email: "RAJ@EXAMPLE.COM", password: "password123" })
      .success,
    true
  );
  assert.equal(
    registerBodySchema.safeParse({
      name: "Raj",
      email: "raj@example.com",
      password: "password123",
      role: "admin",
    }).success,
    false
  );

  assert.equal(loginBodySchema.safeParse({ email: "bad", password: "" }).success, false);

  const futureDate = new Date(Date.now() + 86_400_000).toISOString();
  assert.equal(
    createEventBodySchema.safeParse({
      title: "Launch Event",
      description: "Production engineering summit for cloud teams.",
      venue: "Main Hall",
      eventDate: futureDate,
      totalSeats: 40,
      priceCents: 10000,
    }).success,
    true
  );
  assert.equal(
    createEventBodySchema.safeParse({
      title: "Big Event",
      description: "Exceeds max seat count limit check.",
      venue: "Stadium",
      eventDate: futureDate,
      totalSeats: 5000,
    }).success,
    false
  );

  assert.equal(
    createBookingBodySchema.safeParse({
      eventId: "550e8400-e29b-41d4-a716-446655440000",
      seatNumber: 12,
    }).success,
    true
  );
  assert.equal(
    createBookingBodySchema.safeParse({
      eventId: "not-a-uuid",
      seatNumber: 0,
    }).success,
    false
  );
});

test("HTTP smoke tests verify headers, health, readiness fail-closed, auth guards, and validation", async () => {
  await withServer(async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("x-instance-id"), "api-test-1");
    assert.equal(healthRes.headers.get("x-app-version"), "sha-test123");
    assert.ok(healthRes.headers.get("x-request-id"));

    const readyRes = await fetch(`${baseUrl}/ready`);
    assert.equal(readyRes.status, 503);

    const unauthBook = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: "550e8400-e29b-41d4-a716-446655440000", seatNumber: 1 }),
    });
    assert.equal(unauthBook.status, 401);

    const badJson = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad",
    });
    assert.equal(badJson.status, 400);

    const notFound = await fetch(`${baseUrl}/api/v1/nope`);
    assert.equal(notFound.status, 404);

    // Non-admin user cannot create events
    const userToken = jwt.sign(
      { sub: "550e8400-e29b-41d4-a716-446655440001", email: "u@test.com", name: "User", role: "user" },
      process.env.JWT_SECRET!
    );
    const forbidden = await fetch(`${baseUrl}/api/v1/events`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    assert.equal(forbidden.status, 403);
  });
});
