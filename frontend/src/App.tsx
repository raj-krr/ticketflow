import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, getStoredToken, HttpError, onTelemetry, setStoredToken } from "./api";
import type {
  AuthUser,
  BookingItem,
  EventItem,
  OpsTelemetry,
  RaceResult,
  SeatSlot,
} from "./types";

type View = "events" | "event-detail" | "bookings" | "admin" | "auth";
type EventFilter = "all" | "under1000" | "open";

const FALLBACK_IMAGES = [
  "/images/event-summit.jpg",
  "/images/event-workshop.jpg",
  "/images/event-demo.jpg",
];

function resolveEventImage(ev: EventItem, index: number): string {
  return ev.bannerUrl ?? FALLBACK_IMAGES[index % FALLBACK_IMAGES.length]!;
}

function formatPrice(cents: number): string {
  if (cents <= 0) return "Free";
  return `₹${(cents / 100).toLocaleString("en-IN")}`;
}

function getDateParts(iso: string): { month: string; day: string; full: string } {
  const date = new Date(iso);
  return {
    month: date.toLocaleString("en-US", { month: "short" }),
    day: String(date.getDate()),
    full: date.toLocaleString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
}

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === "CONFIRMED"
      ? "badge badge-green"
      : status === "PENDING"
        ? "badge badge-amber"
        : "badge badge-neutral";
  return (
    <span className={cls}>
      <span className="badge-dot" />
      {status === "PENDING" ? "Confirming" : status === "CONFIRMED" ? "Confirmed" : "Cancelled"}
    </span>
  );
}

const IconTicket = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" />
    <path d="M13 5v2M13 17v2M13 11v2" />
  </svg>
);

const IconCalendar = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect width="18" height="18" x="3" y="4" rx="2" />
    <path d="M16 2v4M8 2v4M3 10h18" />
  </svg>
);

const IconPin = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
    <circle cx="12" cy="10" r="3" />
  </svg>
);

const IconLock = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect width="18" height="11" x="3" y="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>
);

const IconZap = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
  </svg>
);

const IconServer = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect width="20" height="8" x="2" y="2" rx="2" />
    <rect width="20" height="8" x="2" y="14" rx="2" />
    <line x1="6" x2="6.01" y1="6" y2="6" />
    <line x1="6" x2="6.01" y1="18" y2="18" />
  </svg>
);

const IconCloud = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
  </svg>
);

const IconArrow = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12h14M12 5l7 7-7 7" />
  </svg>
);

const ROW_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [view, setView] = useState<View>("events");
  const [telemetry, setTelemetry] = useState<OpsTelemetry | null>(null);
  const [notice, setNotice] = useState<{ type: "error" | "success"; text: string } | null>(null);

  const [events, setEvents] = useState<EventItem[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<EventFilter>("all");

  const [selectedEvent, setSelectedEvent] = useState<EventItem | null>(null);
  const [selectedImage, setSelectedImage] = useState<string>("/images/event-summit.jpg");
  const [seats, setSeats] = useState<SeatSlot[]>([]);
  const [selectedSeat, setSelectedSeat] = useState<number | null>(null);
  const [raceResult, setRaceResult] = useState<RaceResult | null>(null);
  const [busy, setBusy] = useState(false);

  const [myBookings, setMyBookings] = useState<BookingItem[]>([]);
  const [allBookings, setAllBookings] = useState<BookingItem[]>([]);

  // Auth
  const [authTab, setAuthTab] = useState<"login" | "register">("login");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");

  // Admin Create Event
  const [evTitle, setEvTitle] = useState("");
  const [evDesc, setEvDesc] = useState("");
  const [evVenue, setEvVenue] = useState("");
  const [evDate, setEvDate] = useState("");
  const [evSeats, setEvSeats] = useState("40");
  const [evPrice, setEvPrice] = useState("499");
  const [evBanner, setEvBanner] = useState<File | null>(null);
  const [evPreview, setEvPreview] = useState<string | null>(null);

  const flashError = (err: unknown) => {
    setNotice({
      type: "error",
      text: err instanceof Error ? err.message : "Something went wrong.",
    });
  };

  const loadEvents = useCallback(async () => {
    const data = await api.listEvents();
    setEvents(data);
  }, []);

  const loadSeats = useCallback(async (eventId: string) => {
    const data = await api.getSeats(eventId);
    setSeats(data.seats);
  }, []);

  const loadMyBookings = useCallback(async () => {
    const data = await api.myBookings();
    setMyBookings(data);
  }, []);

  const loadAdminData = useCallback(async () => {
    const data = await api.allBookings();
    setAllBookings(data);
  }, []);

  useEffect(() => {
    onTelemetry((t) => setTelemetry(t));
    void api.probeReady().catch(() => undefined);
    void loadEvents().catch(flashError);

    if (getStoredToken()) {
      void api
        .me()
        .then((u) => setUser(u))
        .catch(() => {
          setStoredToken(null);
          setUser(null);
        });
    }
  }, [loadEvents]);

  useEffect(() => {
    if (view !== "event-detail" || !selectedEvent) return;
    if (!seats.some((s) => s.isMine && s.status === "PENDING")) return;
    const timer = setInterval(() => void loadSeats(selectedEvent.id).catch(() => undefined), 1500);
    return () => clearInterval(timer);
  }, [view, selectedEvent, seats, loadSeats]);

  useEffect(() => {
    if (view !== "bookings" || !user) return;
    if (!myBookings.some((b) => b.status === "PENDING")) return;
    const timer = setInterval(() => void loadMyBookings().catch(() => undefined), 1500);
    return () => clearInterval(timer);
  }, [view, user, myBookings, loadMyBookings]);

  const totalOpenSeats = useMemo(
    () => events.reduce((sum, ev) => sum + ev.availableSeats, 0),
    [events]
  );

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (filter === "under1000" && ev.priceCents >= 100000) return false;
      if (filter === "open" && ev.availableSeats <= 0) return false;
      if (q && !ev.title.toLowerCase().includes(q) && !ev.venue.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [events, search, filter]);

  const seatRows = useMemo(() => {
    const rows: Array<{ label: string; left: SeatSlot[]; right: SeatSlot[] }> = [];
    for (let i = 0; i < seats.length; i += 8) {
      const slice = seats.slice(i, i + 8);
      rows.push({
        label: ROW_LETTERS[Math.floor(i / 8)] ?? String(Math.floor(i / 8) + 1),
        left: slice.slice(0, 4),
        right: slice.slice(4, 8),
      });
    }
    return rows;
  }, [seats]);

  const selectedSeatLabel = selectedSeat
    ? `${ROW_LETTERS[Math.floor((selectedSeat - 1) / 8)] ?? ""}${((selectedSeat - 1) % 8) + 1}`
    : "";

  const openEvent = async (ev: EventItem, index: number) => {
    setNotice(null);
    setRaceResult(null);
    setSelectedSeat(null);
    setSelectedEvent(ev);
    setSelectedImage(resolveEventImage(ev, index));
    setView("event-detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
    try {
      await loadSeats(ev.id);
    } catch (err) {
      flashError(err);
    }
  };

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      const result =
        authTab === "login"
          ? await api.login(authEmail, authPassword)
          : await api.register(authName, authEmail, authPassword);
      setStoredToken(result.token);
      setUser(result.user);
      setAuthPassword("");
      setView("events");
      setNotice({ type: "success", text: `Welcome, ${result.user.name}. Ready to reserve seats.` });
      await loadEvents();
    } catch (err) {
      flashError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setView("events");
    setMyBookings([]);
    setAllBookings([]);
    setNotice({ type: "success", text: "Signed out cleanly." });
  };

  const handleBook = async () => {
    if (!selectedEvent || !selectedSeat) return;
    if (!user) {
      setView("auth");
      setNotice({ type: "error", text: "Sign in to reserve your seat." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.bookSeat(selectedEvent.id, selectedSeat);
      setNotice({
        type: "success",
        text: `Seat #${selectedSeat} reserved (${res.data.confirmationCode}). Confirming asynchronously via ${res.instanceId}.`,
      });
      setSelectedSeat(null);
      await Promise.all([loadSeats(selectedEvent.id), loadEvents()]);
    } catch (err) {
      flashError(err);
      await loadSeats(selectedEvent.id).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleRaceDemo = async () => {
    if (!selectedEvent || !selectedSeat) return;
    if (!user) {
      setView("auth");
      setNotice({ type: "error", text: "Sign in to run the concurrency stress test." });
      return;
    }
    const targetSeat = selectedSeat;
    setBusy(true);
    setNotice(null);
    setRaceResult(null);

    try {
      const settled = await Promise.allSettled(
        Array.from({ length: 10 }, () => api.bookSeat(selectedEvent.id, targetSeat))
      );

      let won = 0;
      let conflicts = 0;
      let otherErrors = 0;
      const instances = new Set<string>();

      for (const item of settled) {
        if (item.status === "fulfilled") {
          won += 1;
          instances.add(item.value.instanceId);
        } else if (item.reason instanceof HttpError) {
          instances.add(item.reason.instanceId);
          if (item.reason.status === 409) conflicts += 1;
          else otherErrors += 1;
        } else {
          otherErrors += 1;
        }
      }

      setRaceResult({
        seatNumber: targetSeat,
        total: 10,
        won,
        conflicts,
        otherErrors,
        instancesSeen: Array.from(instances),
      });
      setSelectedSeat(null);
      await Promise.all([loadSeats(selectedEvent.id), loadEvents()]);
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async (bookingId: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await api.cancelBooking(bookingId);
      setNotice({ type: "success", text: "Booking cancelled. Seat released immediately." });
      if (view === "event-detail" && selectedEvent) {
        await Promise.all([loadSeats(selectedEvent.id), loadEvents()]);
      } else if (view === "bookings") {
        await Promise.all([loadMyBookings(), loadEvents()]);
      } else if (view === "admin") {
        await Promise.all([loadAdminData(), loadEvents()]);
      }
    } catch (err) {
      flashError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("title", evTitle);
      fd.append("description", evDesc);
      fd.append("venue", evVenue);
      fd.append("eventDate", new Date(evDate).toISOString());
      fd.append("totalSeats", evSeats);
      fd.append("priceCents", String(Math.round(Number(evPrice || 0) * 100)));
      if (evBanner) fd.append("banner", evBanner);

      await api.createEvent(fd);
      setEvTitle("");
      setEvDesc("");
      setEvVenue("");
      setEvDate("");
      setEvSeats("40");
      setEvPrice("499");
      setEvBanner(null);
      setEvPreview(null);
      setNotice({ type: "success", text: "Event published with banner stored privately." });
      await loadEvents();
    } catch (err) {
      flashError(err);
    } finally {
      setBusy(false);
    }
  };

  const switchView = async (next: View) => {
    setNotice(null);
    setView(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
    try {
      if (next === "events") await loadEvents();
      if (next === "bookings" && user) await loadMyBookings();
      if (next === "admin" && user?.role === "admin") await loadAdminData();
    } catch (err) {
      flashError(err);
    }
  };

  const renderSeatButton = (slot: SeatSlot) => {
    const isSelected = selectedSeat === slot.seatNumber;
    let cls = "seat seat-available";
    if (isSelected) cls = "seat seat-selected";
    else if (slot.isMine && slot.status === "CONFIRMED") cls = "seat seat-mine-confirmed";
    else if (slot.isMine && slot.status === "PENDING") cls = "seat seat-mine-pending";
    else if (slot.status !== "AVAILABLE") cls = "seat seat-taken";

    return (
      <button
        key={slot.seatNumber}
        className={cls}
        disabled={slot.status !== "AVAILABLE" && !slot.isMine}
        title={`Seat #${slot.seatNumber} · ${slot.status}`}
        onClick={() => {
          if (slot.status === "AVAILABLE") {
            setSelectedSeat(isSelected ? null : slot.seatNumber);
          } else if (slot.isMine && slot.bookingId) {
            if (window.confirm(`Cancel your booking for seat #${slot.seatNumber}?`)) {
              void handleCancel(slot.bookingId);
            }
          }
        }}
      >
        {slot.seatNumber}
      </button>
    );
  };

  return (
    <>
      {/* FLOATING BUBBLE NAVBAR */}
      <div className="nav-dock">
        <header className="topbar">
          <div className="brand" onClick={() => void switchView("events")}>
            <div className="brand-mark"><IconTicket /></div>
            <div>
              <div className="brand-title">TicketFlow</div>
              <div className="brand-sub">Live Seat Reservations</div>
            </div>
          </div>

          <nav className="nav-pills">
            <button
              className={`nav-pill ${view === "events" || view === "event-detail" ? "active" : ""}`}
              onClick={() => void switchView("events")}
            >
              Events
            </button>
            {user && (
              <button
                className={`nav-pill ${view === "bookings" ? "active" : ""}`}
                onClick={() => void switchView("bookings")}
              >
                My Tickets
              </button>
            )}
            {user?.role === "admin" && (
              <button
                className={`nav-pill ${view === "admin" ? "active" : ""}`}
                onClick={() => void switchView("admin")}
              >
                Admin
              </button>
            )}
          </nav>

          <div className="nav-right">
            {telemetry && (
              <span className="live-node mono" title="Load-balanced API instance serving requests">
                <span className="pulse-dot" />
                {telemetry.instanceId}
              </span>
            )}
            {user ? (
              <>
                <div className="user-pill">
                  <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
                  <span>{user.name.split(" ")[0]}</span>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={handleLogout}>
                  Sign out
                </button>
              </>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={() => setView("auth")}>
                Sign in
              </button>
            )}
          </div>
        </header>
      </div>

      <main className="container">
        {notice && (
          <div className={`notice fade-up ${notice.type === "error" ? "notice-error" : "notice-success"}`}>
            <span>{notice.text}</span>
            <button className="notice-close" onClick={() => setNotice(null)}>✕</button>
          </div>
        )}

        {/* ---- EVENTS VIEW ---- */}
        {view === "events" && (
          <>
            <section className="hero-card fade-up">
              <div className="hero-copy">
                <div className="eyebrow-pill">
                  <span className="pulse-dot" />
                  Zero Double-Booking Guarantee
                </div>
                <h1 className="hero-title">Discover events. Reserve your exact seat.</h1>
                <p className="hero-desc">
                  Instant, conflict-free seat locking backed by PostgreSQL transactions, async BullMQ
                  confirmations, and load-balanced Node.js API containers.
                </p>
                <div className="hero-actions">
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      const el = document.getElementById("events-catalog");
                      el?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    Browse Events <IconArrow />
                  </button>
                  {events[0] && (
                    <button className="btn btn-secondary" onClick={() => void openEvent(events[0]!, 0)}>
                      Try Live Seat Map
                    </button>
                  )}
                </div>
                <div className="hero-metrics">
                  <div>
                    <div className="metric-num">{events.length}</div>
                    <div className="metric-label">Curated Events</div>
                  </div>
                  <div>
                    <div className="metric-num">{totalOpenSeats}</div>
                    <div className="metric-label">Seats Open Now</div>
                  </div>
                  <div>
                    <div className="metric-num mono" style={{ fontSize: 18, paddingTop: 3 }}>
                      2× API
                    </div>
                    <div className="metric-label">Active Replicas</div>
                  </div>
                </div>
              </div>

              <div className="hero-media">
                <img src="/images/hero-events.jpg" alt="Modern tech conference venue in daylight" />
                <div className="hero-float-card">
                  <div>
                    <div className="float-title">
                      {events[0]?.title ?? "Upcoming Featured Event"}
                    </div>
                    <div className="float-sub">
                      {events[0]?.venue ?? "Live seat map available"}
                    </div>
                  </div>
                  {events[0] && (
                    <button className="btn btn-accent btn-sm" onClick={() => void openEvent(events[0]!, 0)}>
                      Book Now
                    </button>
                  )}
                </div>
              </div>
            </section>

            <div className="section-bar fade-up delay-1" id="events-catalog">
              <h2 className="section-heading">Upcoming Events</h2>
              <div className="toolbar">
                <input
                  className="search-input"
                  placeholder="Search title or venue..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button
                  className={`filter-chip ${filter === "all" ? "active" : ""}`}
                  onClick={() => setFilter("all")}
                >
                  All
                </button>
                <button
                  className={`filter-chip ${filter === "under1000" ? "active" : ""}`}
                  onClick={() => setFilter("under1000")}
                >
                  Under ₹1,000
                </button>
                <button
                  className={`filter-chip ${filter === "open" ? "active" : ""}`}
                  onClick={() => setFilter("open")}
                >
                  Available
                </button>
              </div>
            </div>

            <div className="event-grid">
              {filteredEvents.map((ev, index) => {
                const dp = getDateParts(ev.eventDate);
                const pct = ev.totalSeats > 0 ? Math.round((ev.bookedSeats / ev.totalSeats) * 100) : 0;
                const imgSrc = resolveEventImage(ev, index);
                return (
                  <article className={`event-card fade-up delay-${(index % 3) + 1}`} key={ev.id}>
                    <div className="event-media">
                      <img src={imgSrc} alt={ev.title} />
                      <div className="media-scrim" />
                      <div className="date-chip">
                        <div className="date-month">{dp.month}</div>
                        <div className="date-day">{dp.day}</div>
                      </div>
                      <div className="price-chip">{formatPrice(ev.priceCents)}</div>
                      <div className="seat-badge-overlay">
                        <span className="pulse-dot" />
                        {ev.availableSeats} seats left
                      </div>
                    </div>

                    <div className="event-body">
                      <h3 className="event-title">{ev.title}</h3>
                      <p className="event-desc">{ev.description}</p>
                      <div className="event-meta"><IconPin /> <span>{ev.venue}</span></div>
                      <div className="event-meta"><IconCalendar /> <span>{dp.full}</span></div>
                    </div>

                    <div className="ticket-perf" />

                    <div className="event-stub">
                      <div className="fill-wrap">
                        <div className="fill-label">{pct}% reserved</div>
                        <div className="progress-track">
                          <div className="progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                      <button className="btn btn-primary btn-sm" onClick={() => void openEvent(ev, index)}>
                        Choose Seat
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {filteredEvents.length === 0 && (
              <div className="panel empty-state">
                No matching events found. Try clearing the search or filter chips.
              </div>
            )}

            <div className="arch-strip fade-up delay-2">
              <div className="arch-item">
                <div className="arch-icon"><IconLock /></div>
                <div>
                  <div className="arch-title">PostgreSQL Seat Lock</div>
                  <div className="arch-sub">Partial unique index + transactions</div>
                </div>
              </div>
              <div className="arch-item">
                <div className="arch-icon"><IconZap /></div>
                <div>
                  <div className="arch-title">BullMQ Redis Queue</div>
                  <div className="arch-sub">Async worker + retries &amp; DLQ</div>
                </div>
              </div>
              <div className="arch-item">
                <div className="arch-icon"><IconServer /></div>
                <div>
                  <div className="arch-title">Nginx Load Balancer</div>
                  <div className="arch-sub">api-1 &amp; api-2 zero-downtime</div>
                </div>
              </div>
              <div className="arch-item">
                <div className="arch-icon"><IconCloud /></div>
                <div>
                  <div className="arch-title">AWS S3 &amp; OIDC CI/CD</div>
                  <div className="arch-sub">Presigned banners · Trivy · ECR</div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ---- EVENT DETAIL / THEATER SEAT MAP ---- */}
        {view === "event-detail" && selectedEvent && (
          <div className="fade-up">
            <div className="detail-banner">
              <img src={selectedImage} alt={selectedEvent.title} />
              <div className="detail-banner-overlay">
                <button
                  className="btn btn-secondary btn-sm"
                  style={{ width: "fit-content", background: "rgba(255,255,255,0.92)" }}
                  onClick={() => void switchView("events")}
                >
                  ← All events
                </button>
                <div>
                  <h1 style={{ fontSize: 30, fontWeight: 800, letterSpacing: "-0.03em" }}>
                    {selectedEvent.title}
                  </h1>
                  <p style={{ fontSize: 13.5, color: "#e2e8f0", marginTop: 4 }}>
                    {selectedEvent.venue} · {getDateParts(selectedEvent.eventDate).full} ·{" "}
                    {formatPrice(selectedEvent.priceCents)}
                  </p>
                </div>
              </div>
            </div>

            <div className="detail-layout">
              <div className="panel">
                <div className="stage-wrap">
                  <div className="stage-glow" />
                  <div className="stage-arc" />
                  <div className="stage-label">Main Stage / Screen</div>
                </div>

                <div className="seat-rows">
                  {seatRows.map((row) => (
                    <div className="seat-row" key={row.label}>
                      <span className="row-label">{row.label}</span>
                      <div className="seat-bank">{row.left.map(renderSeatButton)}</div>
                      <div className="aisle-gap" />
                      <div className="seat-bank">{row.right.map(renderSeatButton)}</div>
                      <span className="row-label">{row.label}</span>
                    </div>
                  ))}
                </div>

                <div className="legend">
                  <span className="legend-item">
                    <span className="legend-swatch" style={{ background: "#fff", borderColor: "#cbd5e1" }} /> Available
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch" style={{ background: "#0f172a", borderColor: "#0f172a" }} /> Selected
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch" style={{ background: "#fffbeb", borderColor: "#fbbf24" }} /> Queue Confirming
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch" style={{ background: "#eff6ff", borderColor: "#60a5fa" }} /> Your Seat (click to cancel)
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch" style={{ background: "#f1f5f9", borderColor: "#cbd5e1" }} /> Booked
                  </span>
                </div>
              </div>

              <aside className="panel sticky-sidebar">
                <h2 className="panel-title">Your Pass Preview</h2>
                <p className="panel-subtitle">Click an open seat to preview and reserve it.</p>

                {selectedSeat ? (
                  <>
                    <div className="pass-card">
                      <div className="pass-top">
                        <span>TicketFlow Pass</span>
                        <span>Row {selectedSeatLabel}</span>
                      </div>
                      <div className="pass-seat">Seat #{selectedSeat}</div>
                      <div className="pass-meta">{selectedEvent.title}</div>
                      <div className="pass-divider" />
                      <div className="pass-row">
                        <span>Total</span>
                        <strong>{formatPrice(selectedEvent.priceCents)}</strong>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                      <button className="btn btn-accent btn-full" disabled={busy} onClick={() => void handleBook()}>
                        {busy ? "Reserving..." : `Confirm Seat #${selectedSeat}`}
                      </button>
                      <button className="btn btn-secondary btn-full" disabled={busy} onClick={() => void handleRaceDemo()}>
                        <IconZap /> Run 10× Concurrency Test
                      </button>
                    </div>
                    <p style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 10 }}>
                      Sends 10 simultaneous booking requests across both API replicas to prove only <strong>1 wins</strong>.
                    </p>
                  </>
                ) : (
                  <div className="empty-state" style={{ padding: "26px 12px" }}>
                    Select any open white seat on the theater map to generate your pass preview.
                  </div>
                )}

                {raceResult && (
                  <div className="race-card">
                    <strong style={{ fontSize: 12.5 }}>Race Test Result · Seat #{raceResult.seatNumber}</strong>
                    <div className="race-grid">
                      <div className="race-box">
                        <span className="race-num" style={{ color: "var(--green-text)" }}>{raceResult.won}</span>
                        <span className="race-label">201 Won</span>
                      </div>
                      <div className="race-box">
                        <span className="race-num" style={{ color: "var(--amber-text)" }}>{raceResult.conflicts}</span>
                        <span className="race-label">409 Blocked</span>
                      </div>
                      <div className="race-box">
                        <span className="race-num" style={{ color: "var(--red-text)" }}>{raceResult.otherErrors}</span>
                        <span className="race-label">Errors</span>
                      </div>
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--ink-secondary)", marginTop: 10 }}>
                      Nodes hit: <span className="mono">{raceResult.instancesSeen.join(", ")}</span>
                    </div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}

        {/* ---- MY BOOKINGS ---- */}
        {view === "bookings" && (
          <div className="panel fade-up">
            <div className="section-bar" style={{ marginBottom: 4 }}>
              <div>
                <h1 className="section-heading">My Tickets</h1>
                <p className="panel-subtitle">
                  Live status automatically transitions from Confirming to Confirmed via BullMQ worker.
                </p>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={() => void loadMyBookings()}>
                Refresh
              </button>
            </div>

            {myBookings.length > 0 ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Seat</th>
                      <th>Confirmation Code</th>
                      <th>Status</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {myBookings.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{b.eventTitle}</div>
                          <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>{b.eventVenue}</div>
                        </td>
                        <td className="mono" style={{ fontWeight: 600 }}>#{b.seatNumber}</td>
                        <td><span className="code-chip">{b.confirmationCode}</span></td>
                        <td><StatusBadge status={b.status} /></td>
                        <td style={{ textAlign: "right" }}>
                          {b.status !== "CANCELLED" ? (
                            <button className="btn btn-danger-outline btn-sm" disabled={busy} onClick={() => void handleCancel(b.id)}>
                              Cancel
                            </button>
                          ) : (
                            <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>Released</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state">No tickets reserved yet. Browse events to book your first seat.</div>
            )}
          </div>
        )}

        {/* ---- ADMIN CONSOLE ---- */}
        {view === "admin" && user?.role === "admin" && (
          <div className="detail-layout fade-up">
            <div className="panel">
              <h2 className="panel-title">Publish Event</h2>
              <p className="panel-subtitle" style={{ marginBottom: 18 }}>
                Banner images upload directly to private S3 storage (presigned URLs).
              </p>

              <form onSubmit={(e) => void handleCreateEvent(e)}>
                <div className="field">
                  <label>Event title</label>
                  <input required value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="Cloud Architecture Forum" />
                </div>
                <div className="field">
                  <label>Venue</label>
                  <input required value={evVenue} onChange={(e) => setEvVenue(e.target.value)} placeholder="Grand Auditorium, Hall A" />
                </div>
                <div className="field">
                  <label>Description</label>
                  <textarea required rows={3} value={evDesc} onChange={(e) => setEvDesc(e.target.value)} placeholder="Short event summary..." />
                </div>
                <div className="field">
                  <label>Date &amp; time</label>
                  <input required type="datetime-local" value={evDate} onChange={(e) => setEvDate(e.target.value)} />
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>Total seats (1–500)</label>
                    <input required type="number" min={1} max={500} value={evSeats} onChange={(e) => setEvSeats(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Price (₹)</label>
                    <input required type="number" min={0} step="1" value={evPrice} onChange={(e) => setEvPrice(e.target.value)} />
                  </div>
                </div>
                <div className="field">
                  <label>Banner image (JPEG / PNG / WebP · max 5 MB)</label>
                  <div className="dropzone">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        setEvBanner(file);
                        setEvPreview(file ? URL.createObjectURL(file) : null);
                      }}
                    />
                    {evPreview && <img src={evPreview} alt="Preview" className="preview-img" />}
                  </div>
                </div>
                <button className="btn btn-primary btn-full" disabled={busy} type="submit">
                  {busy ? "Publishing..." : "Publish Event"}
                </button>
              </form>
            </div>

            <div className="panel">
              <h2 className="panel-title">All Reservations ({allBookings.length})</h2>
              <p className="panel-subtitle">Real-time booking audit log across attendees.</p>
              {allBookings.length > 0 ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Event</th>
                        <th>Attendee</th>
                        <th>Seat</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allBookings.map((b) => (
                        <tr key={b.id}>
                          <td style={{ fontWeight: 600 }}>{b.eventTitle}</td>
                          <td style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>{b.userEmail}</td>
                          <td className="mono">#{b.seatNumber}</td>
                          <td><StatusBadge status={b.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">No reservations recorded yet.</div>
              )}
            </div>
          </div>
        )}

        {/* ---- AUTH ---- */}
        {view === "auth" && (
          <div className="auth-shell fade-up">
            <div className="auth-visual">
              <img src="/images/hero-events.jpg" alt="Modern event atrium" />
              <div className="auth-visual-overlay">
                <div className="eyebrow-pill" style={{ background: "rgba(255,255,255,0.16)", borderColor: "rgba(255,255,255,0.3)", color: "#fff" }}>
                  TicketFlow Portal
                </div>
                <h2>Seamless booking with zero double-sells.</h2>
                <p>
                  Backed by PostgreSQL partial unique locks, Redis BullMQ workers, and load-balanced
                  Express APIs behind Nginx.
                </p>
              </div>
            </div>

            <div className="auth-form-pane">
              <div className="tabs">
                <button className={`tab ${authTab === "login" ? "active" : ""}`} onClick={() => setAuthTab("login")}>
                  Sign in
                </button>
                <button className={`tab ${authTab === "register" ? "active" : ""}`} onClick={() => setAuthTab("register")}>
                  Create account
                </button>
              </div>

              <form onSubmit={(e) => void handleAuthSubmit(e)}>
                {authTab === "register" && (
                  <div className="field">
                    <label>Full name</label>
                    <input required value={authName} onChange={(e) => setAuthName(e.target.value)} placeholder="Raj Kumar" />
                  </div>
                )}
                <div className="field">
                  <label>Email address</label>
                  <input required type="email" value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="you@example.com" />
                </div>
                <div className="field">
                  <label>Password</label>
                  <input
                    required
                    type="password"
                    minLength={authTab === "register" ? 8 : 1}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder={authTab === "register" ? "At least 8 characters" : "Enter password"}
                  />
                </div>
                <button className="btn btn-primary btn-full" type="submit" disabled={busy} style={{ marginTop: 6 }}>
                  {busy ? "Please wait..." : authTab === "login" ? "Sign in" : "Create account"}
                </button>
              </form>
            </div>
          </div>
        )}
      </main>

      <footer className="footer">
        <span>TicketFlow · Crafted with PostgreSQL, Redis BullMQ, React &amp; Docker</span>
        {telemetry && (
          <span className="mono">
            {telemetry.instanceId} · v{telemetry.appVersion}
          </span>
        )}
      </footer>
    </>
  );
}
