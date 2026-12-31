import { query } from "../config/db.js";
import type { EventDTO, EventRow } from "../types/domain.js";
import { ApiError } from "../utils/ApiError.js";
import type { CreateEventInput, ListEventsQuery } from "../validators/schemas.js";
import { readLocalBanner, resolveBannerUrl, uploadEventBanner } from "./storage.service.js";

type EventWithCountRow = EventRow & { booked_seats: string };

async function toEventDTO(row: EventWithCountRow): Promise<EventDTO> {
  const booked = Number(row.booked_seats ?? "0");
  const bannerUrl = await resolveBannerUrl(row.id, row.banner_key);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    venue: row.venue,
    eventDate: row.event_date.toISOString(),
    totalSeats: row.total_seats,
    bookedSeats: booked,
    availableSeats: Math.max(0, row.total_seats - booked),
    priceCents: row.price_cents,
    bannerUrl,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function listEvents(params: ListEventsQuery): Promise<{
  items: EventDTO[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const offset = (params.page - 1) * params.limit;

  const [rowsRes, countRes] = await Promise.all([
    query<EventWithCountRow>(
      `SELECT e.*,
              COUNT(b.id) FILTER (WHERE b.status IN ('PENDING', 'CONFIRMED'))::text AS booked_seats
       FROM events e
       LEFT JOIN bookings b ON b.event_id = e.id
       GROUP BY e.id
       ORDER BY e.event_date ASC, e.created_at DESC
       LIMIT $1 OFFSET $2`,
      [params.limit, offset]
    ),
    query<{ count: string }>("SELECT COUNT(*)::text AS count FROM events"),
  ]);

  const total = Number(countRes.rows[0]?.count ?? "0");
  const items = await Promise.all(rowsRes.rows.map((row) => toEventDTO(row)));

  return {
    items,
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function getEventById(id: string): Promise<EventDTO> {
  const result = await query<EventWithCountRow>(
    `SELECT e.*,
            COUNT(b.id) FILTER (WHERE b.status IN ('PENDING', 'CONFIRMED'))::text AS booked_seats
     FROM events e
     LEFT JOIN bookings b ON b.event_id = e.id
     WHERE e.id = $1
     GROUP BY e.id`,
    [id]
  );

  const row = result.rows[0];
  if (!row) {
    throw new ApiError(404, "Event not found.", { code: "EVENT_NOT_FOUND" });
  }
  return toEventDTO(row);
}

export async function getEventSeats(eventId: string, viewerUserId?: string): Promise<{
  eventId: string;
  totalSeats: number;
  seats: Array<{
    seatNumber: number;
    status: "AVAILABLE" | "PENDING" | "CONFIRMED";
    isMine: boolean;
    bookingId: string | null;
  }>;
}> {
  const eventRes = await query<{ id: string; total_seats: number }>(
    "SELECT id, total_seats FROM events WHERE id = $1",
    [eventId]
  );
  const eventRow = eventRes.rows[0];
  if (!eventRow) {
    throw new ApiError(404, "Event not found.", { code: "EVENT_NOT_FOUND" });
  }

  const bookingsRes = await query<{
    id: string;
    seat_number: number;
    status: "PENDING" | "CONFIRMED";
    user_id: string;
  }>(
    `SELECT id, seat_number, status, user_id
     FROM bookings
     WHERE event_id = $1 AND status IN ('PENDING', 'CONFIRMED')`,
    [eventId]
  );

  const seatMap = new Map(bookingsRes.rows.map((row) => [row.seat_number, row]));
  const seats = Array.from({ length: eventRow.total_seats }, (_, idx) => {
    const seatNumber = idx + 1;
    const booking = seatMap.get(seatNumber);
    if (!booking) {
      return { seatNumber, status: "AVAILABLE" as const, isMine: false, bookingId: null };
    }
    const isMine = viewerUserId !== undefined && booking.user_id === viewerUserId;
    return {
      seatNumber,
      status: booking.status,
      isMine,
      bookingId: isMine ? booking.id : null,
    };
  });

  return {
    eventId: eventRow.id,
    totalSeats: eventRow.total_seats,
    seats,
  };
}

export async function createEvent(
  input: CreateEventInput,
  createdBy: string,
  bannerFile?: Express.Multer.File
): Promise<EventDTO> {
  let bannerKey: string | null = null;
  let bannerContentType: string | null = null;

  if (bannerFile) {
    const uploaded = await uploadEventBanner(bannerFile);
    bannerKey = uploaded.key;
    bannerContentType = uploaded.contentType;
  }

  const result = await query<EventRow>(
    `INSERT INTO events
       (title, description, venue, event_date, total_seats, price_cents, banner_key, banner_content_type, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      input.title,
      input.description,
      input.venue,
      input.eventDate,
      input.totalSeats,
      input.priceCents,
      bannerKey,
      bannerContentType,
      createdBy,
    ]
  );

  const created = result.rows[0];
  if (!created) {
    throw new ApiError(500, "Failed to create event.");
  }
  return toEventDTO({ ...created, booked_seats: "0" });
}

export async function getEventLocalBanner(eventId: string): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  const result = await query<{ banner_key: string | null; banner_content_type: string | null }>(
    "SELECT banner_key, banner_content_type FROM events WHERE id = $1",
    [eventId]
  );
  const row = result.rows[0];
  if (!row || !row.banner_key) {
    throw new ApiError(404, "Event banner not found.", { code: "BANNER_NOT_FOUND" });
  }
  const buffer = await readLocalBanner(row.banner_key);
  return { buffer, contentType: row.banner_content_type ?? "image/jpeg" };
}
