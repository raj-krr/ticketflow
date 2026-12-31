import type {
  AuthUser,
  BookingItem,
  EventItem,
  OpsTelemetry,
  SeatSlot,
} from "./types";

interface ApiEnvelope<T> {
  success: boolean;
  statusCode: number;
  message: string;
  data: T;
  code?: string;
  details?: Array<{ field: string; message: string }>;
}

const TOKEN_KEY = "ticketflow_jwt";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

let telemetryListener: ((t: OpsTelemetry) => void) | null = null;
export function onTelemetry(fn: (t: OpsTelemetry) => void): void {
  telemetryListener = fn;
}

export class HttpError extends Error {
  public readonly status: number;
  public readonly instanceId: string;

  constructor(status: number, message: string, instanceId = "unknown") {
    super(message);
    this.status = status;
    this.instanceId = instanceId;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<{ data: T; instanceId: string }> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...options, headers });
  const instanceId = res.headers.get("x-instance-id") ?? "unknown";
  const appVersion = res.headers.get("x-app-version") ?? "local";
  const requestId = res.headers.get("x-request-id") ?? "";

  if (telemetryListener && instanceId !== "unknown") {
    telemetryListener({ instanceId, appVersion, requestId });
  }

  const payload = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!res.ok || !payload?.success) {
    const detailText =
      payload?.details && payload.details.length > 0
        ? ` (${payload.details.map((d) => `${d.field}: ${d.message}`).join("; ")})`
        : "";
    throw new HttpError(
      res.status,
      (payload?.message ?? `Request failed (${res.status})`) + detailText,
      instanceId
    );
  }

  return { data: payload.data, instanceId };
}

export const api = {
  async register(name: string, email: string, password: string) {
    const res = await request<{ user: AuthUser; token: string }>("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password }),
    });
    return res.data;
  },

  async login(email: string, password: string) {
    const res = await request<{ user: AuthUser; token: string }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    return res.data;
  },

  async me() {
    const res = await request<AuthUser>("/api/v1/auth/me");
    return res.data;
  },

  async listEvents() {
    const res = await request<EventItem[]>("/api/v1/events?page=1&limit=50");
    return res.data;
  },

  async getSeats(eventId: string) {
    const res = await request<{ eventId: string; totalSeats: number; seats: SeatSlot[] }>(
      `/api/v1/events/${eventId}/seats`
    );
    return res.data;
  },

  async createEvent(formData: FormData) {
    const res = await request<EventItem>("/api/v1/events", {
      method: "POST",
      body: formData,
    });
    return res.data;
  },

  async bookSeat(eventId: string, seatNumber: number) {
    return request<BookingItem>("/api/v1/bookings", {
      method: "POST",
      body: JSON.stringify({ eventId, seatNumber }),
    });
  },

  async myBookings() {
    const res = await request<BookingItem[]>("/api/v1/bookings/me");
    return res.data;
  },

  async allBookings() {
    const res = await request<BookingItem[]>("/api/v1/bookings");
    return res.data;
  },

  async cancelBooking(bookingId: string) {
    const res = await request<BookingItem>(`/api/v1/bookings/${bookingId}/cancel`, {
      method: "POST",
    });
    return res.data;
  },

  async probeReady() {
    return request<{ status: string; instanceId: string; version: string }>("/ready");
  },
};
