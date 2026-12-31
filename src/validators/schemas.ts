import { z } from "zod";

export const uuidParamSchema = z.object({
  id: z.string().uuid("Invalid UUID format"),
});

export const registerBodySchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
    email: z.string().trim().toLowerCase().email("Provide a valid email address").max(120),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(100, "Password is too long"),
  })
  .strict();

export const loginBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Provide a valid email address"),
    password: z.string().min(1, "Password is required").max(100),
  })
  .strict();

export const createEventBodySchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(120),
  description: z.string().trim().min(10, "Description must be at least 10 characters").max(2000),
  venue: z.string().trim().min(3, "Venue must be at least 3 characters").max(160),
  eventDate: z.coerce
    .date({ error: "Provide a valid ISO eventDate" })
    .refine((d) => d.getTime() > Date.now() - 60_000, "Event date must be in the future"),
  totalSeats: z.coerce.number().int().min(1, "Minimum 1 seat").max(500, "Maximum 500 seats"),
  priceCents: z.coerce.number().int().min(0, "Price cannot be negative").max(100_000_000).default(0),
});

export const createBookingBodySchema = z
  .object({
    eventId: z.string().uuid("Invalid eventId UUID"),
    seatNumber: z.coerce.number().int().min(1, "Seat number must be at least 1").max(500),
  })
  .strict();

export const listEventsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

export type RegisterInput = z.infer<typeof registerBodySchema>;
export type LoginInput = z.infer<typeof loginBodySchema>;
export type CreateEventInput = z.infer<typeof createEventBodySchema>;
export type CreateBookingInput = z.infer<typeof createBookingBodySchema>;
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;
