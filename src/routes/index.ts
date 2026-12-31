import { Router } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";
import * as authController from "../controllers/auth.controller.js";
import * as bookingController from "../controllers/booking.controller.js";
import * as eventController from "../controllers/event.controller.js";
import { getLiveness, getReadiness } from "../controllers/health.controller.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import { uploadBannerMiddleware } from "../middlewares/upload.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { ApiError } from "../utils/ApiError.js";
import { sendSuccess } from "../utils/ApiResponse.js";
import {
  createBookingBodySchema,
  createEventBodySchema,
  listEventsQuerySchema,
  loginBodySchema,
  registerBodySchema,
  uuidParamSchema,
} from "../validators/schemas.js";

const rootRouter = Router();

// Root health probes for Docker, Nginx, and CloudWatch monitoring
rootRouter.get("/health", getLiveness);
rootRouter.get("/ready", getReadiness);

rootRouter.get("/api", (_req, res) => {
  sendSuccess(res, 200, "TicketFlow API is running", {
    service: "ticketflow-api",
    instanceId: env.INSTANCE_ID,
    version: env.APP_VERSION,
    endpoints: {
      health: "/health",
      ready: "/ready",
      auth: "/api/v1/auth",
      events: "/api/v1/events",
      bookings: "/api/v1/bookings",
    },
  });
});

// Tighter brute-force limiter on auth endpoints
const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(new ApiError(429, "Too many authentication attempts. Please wait and retry."));
  },
});

const apiV1 = Router();
apiV1.get("/health", getLiveness);
apiV1.get("/ready", getReadiness);

// Auth
const authRouter = Router();
authRouter.post("/register", authLimiter, validate({ body: registerBodySchema }), authController.register);
authRouter.post("/login", authLimiter, validate({ body: loginBodySchema }), authController.login);
authRouter.get("/me", authenticate, authController.me);
apiV1.use("/auth", authRouter);

// Events
const eventsRouter = Router();
eventsRouter.get("/", validate({ query: listEventsQuerySchema }), eventController.list);
eventsRouter.get("/:id", validate({ params: uuidParamSchema }), eventController.getOne);
eventsRouter.get("/:id/seats", validate({ params: uuidParamSchema }), eventController.getSeats);
eventsRouter.get("/:id/banner", validate({ params: uuidParamSchema }), eventController.serveLocalBanner);
eventsRouter.post(
  "/",
  authenticate,
  authorize("admin"),
  uploadBannerMiddleware,
  validate({ body: createEventBodySchema }),
  eventController.create
);
apiV1.use("/events", eventsRouter);

// Bookings
const bookingsRouter = Router();
bookingsRouter.use(authenticate);
bookingsRouter.get("/me", bookingController.listMine);
bookingsRouter.get("/", authorize("admin"), bookingController.listAll);
bookingsRouter.post("/", validate({ body: createBookingBodySchema }), bookingController.create);
bookingsRouter.post("/:id/cancel", validate({ params: uuidParamSchema }), bookingController.cancel);
bookingsRouter.delete("/:id", validate({ params: uuidParamSchema }), bookingController.cancel);
apiV1.use("/bookings", bookingsRouter);

rootRouter.use("/api/v1", apiV1);

export { rootRouter };
