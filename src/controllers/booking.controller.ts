import * as bookingService from "../services/booking.service.js";
import { sendSuccess } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type { CreateBookingInput } from "../validators/schemas.js";

export const create = asyncHandler(async (req, res) => {
  const booking = await bookingService.bookSeat(req.body as CreateBookingInput, req.user!);
  sendSuccess(res, 201, "Seat reserved. Confirmation queued for processing.", booking);
});

export const listMine = asyncHandler(async (req, res) => {
  const bookings = await bookingService.listUserBookings(req.user!);
  sendSuccess(res, 200, "Bookings fetched successfully", bookings);
});

export const listAll = asyncHandler(async (_req, res) => {
  const bookings = await bookingService.listAllBookings();
  sendSuccess(res, 200, "All bookings fetched successfully", bookings);
});

export const cancel = asyncHandler(async (req, res) => {
  const { id } = req.params as { id: string };
  const cancelled = await bookingService.cancelBooking(id, req.user!);
  sendSuccess(res, 200, "Booking cancelled and seat released.", cancelled);
});
