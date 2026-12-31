import type { Request } from "express";

export type UserRole = "admin" | "user";
export type BookingStatus = "PENDING" | "CONFIRMED" | "CANCELLED";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  created_at: Date;
  updated_at: Date;
}

export interface EventRow {
  id: string;
  title: string;
  description: string;
  venue: string;
  event_date: Date;
  total_seats: number;
  price_cents: number;
  banner_key: string | null;
  banner_content_type: string | null;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

export interface EventDTO {
  id: string;
  title: string;
  description: string;
  venue: string;
  eventDate: string;
  totalSeats: number;
  bookedSeats: number;
  availableSeats: number;
  priceCents: number;
  bannerUrl: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookingRow {
  id: string;
  event_id: string;
  user_id: string;
  seat_number: number;
  status: BookingStatus;
  confirmation_code: string;
  confirmation_sent_at: Date | null;
  queue_job_id: string | null;
  failure_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface BookingDTO {
  id: string;
  eventId: string;
  eventTitle?: string;
  eventVenue?: string;
  eventDate?: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  seatNumber: number;
  status: BookingStatus;
  confirmationCode: string;
  confirmationSentAt: string | null;
  queueJobId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookingJobData {
  bookingId: string;
  eventId: string;
  eventTitle: string;
  userId: string;
  userEmail: string;
  userName: string;
  seatNumber: number;
  confirmationCode: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
    }
  }
}
