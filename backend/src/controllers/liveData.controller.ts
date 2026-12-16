import { Request, Response, NextFunction } from "express";
import redis from "../services/redis.service";
import {
  isHiddenAt,
  openPeriodOf,
  periodsToHide,
  readingViewFor,
} from "../services/offline-periods.service";
import { convertSensorTimestampToUTC } from "../utils/timezone";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LiveEntry = { value: number; at: string };

/**
 * The live readings the caller may see. For every role but admin, nothing
 * while the station is shown as offline, and no value observed inside one of
 * its offline periods (offline-periods.service.ts).
 */
const visibleLiveReadings = async (
  req: Request,
  deviceId: string,
  readings: Record<string, LiveEntry>,
): Promise<Record<string, LiveEntry>> => {
  const periods = await periodsToHide(readingViewFor(req.user), [deviceId]);
  if (periods.length === 0) return readings;
  if (openPeriodOf(periods, deviceId)) return {};

  return Object.fromEntries(
    Object.entries(readings).filter(([, entry]) => {
      // `at` is the sensor's own timestamp; one that can't be read is dropped
      const at = entry?.at ? convertSensorTimestampToUTC(entry.at) : null;
      return (
        at !== null &&
        !isNaN(at.getTime()) &&
        !isHiddenAt(periods, deviceId, at)
      );
    }),
  );
};

const REALTIME_PARAMS_TTL = 90; // 90 seconds — matches MQTT 1-minute cadence with buffer

/**
 * GET /api/live/realtime-params
 * Returns the most recent sensor readings pushed by the MQTT subscriber.
 */
export const getRealtimeParams = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { deviceId } = req.query;

    if (!deviceId) {
      res.status(400).json({ success: false, error: "deviceId is required" });
      return;
    }

    // Live data is stored under station UUIDs only
    if (typeof deviceId !== "string" || !UUID_PATTERN.test(deviceId)) {
      res.status(404).json({ success: false, error: "No live data available" });
      return;
    }

    if (!redis.isRedisAvailable()) {
      res.status(503).json({ success: false, error: "Cache service unavailable" });
      return;
    }

    const key = `live:realtime:${deviceId}`;
    const cached = await redis.get(key);

    if (!cached) {
      res.status(404).json({ success: false, error: "No live data available" });
      return;
    }

    const data = JSON.parse(cached);
    const readings = await visibleLiveReadings(req, deviceId, data.readings ?? {});
    if (Object.keys(readings).length === 0) {
      res.status(404).json({ success: false, error: "No live data available" });
      return;
    }

    res.status(200).json({ success: true, data: { ...data, readings } });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/live/realtime-params/update
 * Stores latest readings in Redis (called by internal MQTT subscriber path).
 */
export const updateRealtimeParams = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { deviceId, timestamp, readings } = req.body;

    if (!deviceId || !readings) {
      res.status(400).json({ success: false, error: "deviceId and readings are required" });
      return;
    }

    const data = {
      timestamp: timestamp || new Date().toISOString(),
      deviceId,
      readings,
    };

    const key = `live:realtime:${deviceId}`;
    const stored = await redis.setWithTTL(key, JSON.stringify(data), REALTIME_PARAMS_TTL);

    if (!stored) {
      res.status(503).json({ success: false, error: "Failed to store data — cache service unavailable" });
      return;
    }

    res.status(200).json({ success: true, message: "Realtime params updated" });
  } catch (error) {
    next(error);
  }
};

export default { getRealtimeParams, updateRealtimeParams };
