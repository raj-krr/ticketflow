import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { readFile } from "node:fs/promises";
import path from "node:path";

const testDbUrl = process.env.TEST_DATABASE_URL;

test(
  "concurrent booking attempts on the same seat never double-book (PostgreSQL unique index)",
  { skip: !testDbUrl ? "Set TEST_DATABASE_URL to run live PostgreSQL concurrency test" : false },
  async () => {
    const pool = new pg.Pool({ connectionString: testDbUrl, max: 25 });
    const eventId = randomUUID();
    const userIds: string[] = [];

    try {
      // Apply schema migration
      const migrationPath = path.resolve("src/db/migrations/001_init.sql");
      const sql = await readFile(migrationPath, "utf8");
      await pool.query(sql);

      // Seed 25 distinct users racing for the exact same seat #7
      for (let i = 0; i < 25; i += 1) {
        const uid = randomUUID();
        userIds.push(uid);
        await pool.query(
          `INSERT INTO users (id, email, name, password_hash, role)
           VALUES ($1, $2, $3, 'test-hash', 'user')`,
          [uid, `race-${uid}@ticketflow.test`, `Racer ${i}`]
        );
      }

      await pool.query(
        `INSERT INTO events (id, title, description, venue, event_date, total_seats, price_cents, created_by)
         VALUES ($1, 'Concurrency Test Event', 'Parallel booking race verification.', 'Test Hall', NOW() + INTERVAL '7 days', 20, 1000, $2)`,
        [eventId, userIds[0]]
      );

      // Fire 25 simultaneous booking transactions for seat 7
      const outcomes = await Promise.allSettled(
        userIds.map(async (uid) => {
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT id, total_seats FROM events WHERE id = $1 FOR SHARE", [
              eventId,
            ]);
            const code = `TF-${randomUUID().slice(0, 8).toUpperCase()}`;
            await client.query(
              `INSERT INTO bookings (event_id, user_id, seat_number, status, confirmation_code)
               VALUES ($1, $2, 7, 'PENDING', $3)`,
              [eventId, uid, code]
            );
            await client.query("COMMIT");
            return "BOOKED";
          } catch (err) {
            await client.query("ROLLBACK");
            const pgErr = err as { code?: string };
            if (pgErr.code === "23505") {
              return "CONFLICT";
            }
            throw err;
          } finally {
            client.release();
          }
        })
      );

      const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
      assert.equal(fulfilled.length, 25, "No unexpected database errors should occur");

      const bookedCount = fulfilled.filter((o) => o.value === "BOOKED").length;
      const conflictCount = fulfilled.filter((o) => o.value === "CONFLICT").length;

      assert.equal(bookedCount, 1, "EXACTLY 1 booking must win seat #7");
      assert.equal(conflictCount, 24, "All remaining 24 attempts must get 23505 conflict");

      // Cancel winning booking and verify seat #7 can immediately be re-booked
      await pool.query(
        `UPDATE bookings SET status = 'CANCELLED' WHERE event_id = $1 AND seat_number = 7 AND status = 'PENDING'`,
        [eventId]
      );
      await pool.query(
        `INSERT INTO bookings (event_id, user_id, seat_number, status, confirmation_code)
         VALUES ($1, $2, 7, 'CONFIRMED', $3)`,
        [eventId, userIds[1], `TF-${randomUUID().slice(0, 8).toUpperCase()}`]
      );

      const active = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM bookings
         WHERE event_id = $1 AND seat_number = 7 AND status IN ('PENDING', 'CONFIRMED')`,
        [eventId]
      );
      assert.equal(Number(active.rows[0]?.count), 1);
    } finally {
      await pool.query("DELETE FROM events WHERE id = $1", [eventId]).catch(() => undefined);
      if (userIds.length > 0) {
        await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [userIds]).catch(() => undefined);
      }
      await pool.end();
    }
  }
);
