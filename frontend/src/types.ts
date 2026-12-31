export type UserRole = "admin" | "user";
export type BookingStatus = "PENDING" | "CONFIRMED" | "CANCELLED";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface EventItem {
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
}

export interface SeatSlot {
  seatNumber: number;
  status: "AVAILABLE" | "PENDING" | "CONFIRMED";
  isMine: boolean;
  bookingId: string | null;
}

export interface BookingItem {
  id: string;
  eventId: string;
  eventTitle?: string;
  eventVenue?: string;
  eventDate?: string;
  userEmail?: string;
  userName?: string;
  seatNumber: number;
  status: BookingStatus;
  confirmationCode: string;
  confirmationSentAt: string | null;
  createdAt: string;
}

export interface OpsTelemetry {
  instanceId: string;
  appVersion: string;
  requestId: string;
}

export interface RaceResult {
  seatNumber: number;
  total: number;
  won: number;
  conflicts: number;
  otherErrors: number;
  instancesSeen: string[];
}
