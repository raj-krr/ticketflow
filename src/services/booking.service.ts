import { randomBytes } from "node:crypto";
import { query, withTransaction } from "../config/db.js";
import { logger } from "../config/logger.js";
import { enqueueBookingConfirmation } from "../queues/booking.queue.js";
import type { AuthUser, BookingDTO, BookingRow } from "../types/domain.js";
import { ApiError } from "../utils/ApiError.js";
import type { CreateBookingInput } from "../validators/schemas.js";

type JoinedBookingRow = BookingRow & {
  event_title?: string;
  event_venue?: string;
  event_date?: Date;
  user_email?: string;
  user_name?: string;
};

function generateConfirmationCode(): string {
  return `TF-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function toBookingDTO(row: JoinedBookingRow): BookingDTO {
  return {
    id: row.id,
    eventId: row.event_id,
    eventTitle: row.event_title,
    eventVenue: row.event_venue,
    eventDate: row.event_date ? row.event_date.toISOString() : undefined,
    userId: row.user_id,
    userEmail: row.user_email,
    userName: row.user_name,
    seatNumber: row.seat_number,
    status: row.status,
    confirmationCode: row.confirmation_code,
    confirmationSentAt: row.confirmation_sent_at ? row.confirmation_sent_at.toISOString() : null,
    queueJobId: row.queue_job_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Concurrency-safe ticket booking:
 *   1. Locks event row (FOR SHARE) inside a PostgreSQL transaction.
 *   2. Validates seat bounds (1..total_seats).
 *   3. Relies on partial UNIQUE index `uniq_active_event_seat` so even 100 parallel
 *      requests hitting api-1 & api-2 simultaneously can NEVER sell a seat twice.
 *   4. Commits BEFORE enqueuing the BullMQ confirmation job so the worker always reads committed data.
 */
export async function bookSeat(input: CreateBookingInput, user: AuthUser): Promise<BookingDTO> {
  const { booking, eventTitle, eventVenue, eventDate } = await withTransaction(async (client) => {
    const eventRes = await client.query<{
      id: string;
      title: string;
      venue: string;
      event_date: Date;
      total_seats: number;
    }>(
      `SELECT id, title, venue, event_date, total_seats
       FROM events
       WHERE id = $1
       FOR SHARE`,
      [input.eventId]
    );

    const eventRow = eventRes.rows[0];
    if (!eventRow) {
      throw new ApiError(404, "Event not found.", { code: "EVENT_NOT_FOUND" });
    }

    if (input.seatNumber > eventRow.total_seats) {
      throw new ApiError(
        400,
        `Seat ${input.seatNumber} does not exist. Valid seats are 1 to ${eventRow.total_seats}.`,
        { code: "INVALID_SEAT_NUMBER" }
      );
    }

    const confirmationCode = generateConfirmationCode();
    const insertRes = await client.query<BookingRow>(
      `INSERT INTO bookings (event_id, user_id, seat_number, status, confirmation_code)
       VALUES ($1, $2, $3, 'PENDING', $4)
       RETURNING *`,
      [input.eventId, user.id, input.seatNumber, confirmationCode]
    );

    return {
      booking: insertRes.rows[0]!,
      eventTitle: eventRow.title,
      eventVenue: eventRow.venue,
      eventDate: eventRow.event_date,
    };
  });

  // Enqueue confirmation job AFTER commit so the worker never races the DB transaction.
  let queueJobId: string | null = null;
  try {
    queueJobId = await enqueueBookingConfirmation({
      bookingId: booking.id,
      eventId: booking.event_id,
      eventTitle,
      userId: user.id,
      userEmail: user.email,
      userName: user.name,
      seatNumber: booking.seat_number,
      confirmationCode: booking.confirmation_code,
    });
    await query("UPDATE bookings SET queue_job_id = $1 WHERE id = $2", [queueJobId, booking.id]);
  } catch (err) {
    logger.error(
      { event: "enqueue_booking_failed", bookingId: booking.id, err },
      "Failed to enqueue booking confirmation; worker reconciliation will retry."
    );
  }

  return toBookingDTO({
    ...booking,
    queue_job_id: queueJobId,
    event_title: eventTitle,
    event_venue: eventVenue,
    event_date: eventDate,
    user_email: user.email,
    user_name: user.name,
  });
}

export async function listUserBookings(user: AuthUser): Promise<BookingDTO[]> {
  const result = await query<JoinedBookingRow>(
    `SELECT b.*, e.title AS event_title, e.venue AS event_venue, e.event_date AS event_date,
            u.email AS user_email, u.name AS user_name
     FROM bookings b
     JOIN events e ON e.id = b.event_id
     JOIN users u ON u.id = b.user_id
     WHERE b.user_id = $1
     ORDER BY b.created_at DESC
     LIMIT 100`,
    [user.id]
  );
  return result.rows.map(toBookingDTO);
}

export async function listAllBookings(): Promise<BookingDTO[]> {
  const result = await query<JoinedBookingRow>(
    `SELECT b.*, e.title AS event_title, e.venue AS event_venue, e.event_date AS event_date,
            u.email AS user_email, u.name AS user_name
     FROM bookings b
     JOIN events e ON e.id = b.event_id
     JOIN users u ON u.id = b.user_id
     ORDER BY b.created_at DESC
     LIMIT 200`
  );
  return result.rows.map(toBookingDTO);
}

export async function cancelBooking(bookingId: string, user: AuthUser): Promise<BookingDTO> {
  const existingRes = await query<BookingRow>("SELECT * FROM bookings WHERE id = $1", [bookingId]);
  const existing = existingRes.rows[0];
  if (!existing) {
    throw new ApiError(404, "Booking not found.", { code: "BOOKING_NOT_FOUND" });
  }

  if (existing.user_id !== user.id && user.role !== "admin") {
    throw new ApiError(403, "You can only cancel your own bookings.", { code: "FORBIDDEN" });
  }

  if (existing.status === "CANCELLED") {
    throw new ApiError(409, "Booking is already cancelled.", { code: "ALREADY_CANCELLED" });
  }

  const updatedRes = await query<JoinedBookingRow>(
    `UPDATE bookings b
     SET status = 'CANCELLED', updated_at = NOW()
     FROM events e
     WHERE b.id = $1 AND b.event_id = e.id AND b.status IN ('PENDING', 'CONFIRMED')
     RETURNING b.*, e.title AS event_title, e.venue AS event_venue, e.event_date AS event_date`,
    [bookingId]
  );

  const updated = updatedRes.rows[0];
  if (!updated) {
    throw new ApiError(409, "Booking could not be cancelled.", { code: "CANCEL_CONFLICT" });
  }

  return toBookingDTO(updated);
}
