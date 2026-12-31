import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import * as eventService from "../services/event.service.js";
import type { JwtPayload } from "../types/domain.js";
import { sendSuccess } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type { CreateEventInput, ListEventsQuery } from "../validators/schemas.js";

function extractOptionalUserId(authHeader?: string): string | undefined {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return undefined;
  try {
    const payload = jwt.verify(authHeader.slice("Bearer ".length).trim(), env.JWT_SECRET) as JwtPayload;
    return payload.sub;
  } catch {
    return undefined;
  }
}

export const list = asyncHandler(async (req, res) => {
  const query = req.query as unknown as ListEventsQuery;
  const result = await eventService.listEvents(query);
  sendSuccess(res, 200, "Events fetched successfully", result.items, {
    pagination: result.pagination,
  });
});

export const getOne = asyncHandler(async (req, res) => {
  const { id } = req.params as { id: string };
  const event = await eventService.getEventById(id);
  sendSuccess(res, 200, "Event fetched successfully", event);
});

export const getSeats = asyncHandler(async (req, res) => {
  const { id } = req.params as { id: string };
  const viewerId = extractOptionalUserId(req.headers.authorization);
  const seats = await eventService.getEventSeats(id, viewerId);
  sendSuccess(res, 200, "Seat map fetched successfully", seats);
});

export const create = asyncHandler(async (req, res) => {
  const body = req.body as CreateEventInput;
  const created = await eventService.createEvent(body, req.user!.id, req.file);
  sendSuccess(res, 201, "Event created successfully", created);
});

export const serveLocalBanner = asyncHandler(async (req, res) => {
  const { id } = req.params as { id: string };
  const { buffer, contentType } = await eventService.getEventLocalBanner(id);
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.status(200).send(buffer);
});
