import { Request, Response } from "express";
import { z } from "zod";
import * as offline from "../services/offline-periods.service";
import { NotFoundError, UnauthorizedError } from "../utils/errors";

/**
 * The Dashboard's "Show as offline" switch, for the admin role only (see
 * device.routes.ts and services/offline-periods.service.ts).
 */

/** The :id parameter: a station ID that isn't a UUID can't exist. */
const stationId = (req: Request): string => {
  const parsed = z.string().uuid().safeParse(req.params.id);
  if (!parsed.success) throw new NotFoundError("Station not found");
  return parsed.data;
};

const userId = (req: Request): string => {
  if (!req.user?.userId) throw new UnauthorizedError();
  return req.user.userId;
};

/** GET /api/devices/:id/offline: whether the station is shown as offline. */
export const getOfflineState = async (req: Request, res: Response) => {
  res.json({ success: true, data: await offline.getOfflineState(stationId(req)) });
};

/** POST /api/devices/:id/offline: "Show as offline", from now. */
export const showAsOffline = async (req: Request, res: Response) => {
  const state = await offline.showAsOffline(stationId(req), userId(req));
  res.status(201).json({ success: true, data: state });
};

/** POST /api/devices/:id/online: "Bring back online", from now. */
export const bringBackOnline = async (req: Request, res: Response) => {
  const state = await offline.bringBackOnline(stationId(req), userId(req));
  res.json({ success: true, data: state });
};
