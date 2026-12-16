/**
 * Telemetry Query Operations
 */

import prisma from "../../../config/database";
import { NotFoundError } from "../../../utils/errors";
import {
  isHiddenAt,
  outsidePeriods,
  periodsToHide,
  visibleReadingsOf,
  type ReadingView,
} from "../../offline-periods.service";

// Every read takes the caller's view (offline-periods.service.ts): "public",
// the default, leaves out readings inside a station's offline periods; "all"
// (the admin role) gets every stored reading.

interface QueryOptions {
  page?: number;
  limit?: number;
  deviceId?: string;
  parameter?: string;
  dataQuality?: string;
  startDate?: Date;
  endDate?: Date;
  view?: ReadingView;
}

/**
 * Get telemetry readings with filtering and pagination
 */
export const getReadings = async (options: QueryOptions) => {
  const {
    page = 1,
    limit = 100,
    deviceId,
    startDate,
    endDate,
    dataQuality,
    view = "public",
  } = options;

  const filters: any = {};

  if (deviceId) filters.deviceId = deviceId;
  if (dataQuality) filters.dataQuality = dataQuality;
  if (startDate && endDate) {
    filters.observedAt = {
      gte: startDate,
      lte: endDate,
    };
  }

  const periods = await periodsToHide(view, deviceId ? [deviceId] : undefined);
  const where = { AND: [filters, outsidePeriods(periods)] };

  const [data, total] = await Promise.all([
    prisma.telemetryProcessed.findMany({
      where,
      orderBy: { observedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        device: {
          select: { name: true, deviceCode: true, location: true },
        },
      },
    }),
    prisma.telemetryProcessed.count({ where }),
  ]);

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

/**
 * Get a single reading by recordId
 */
export const getReadingById = async (id: string, view: ReadingView = "public") => {
  // findFirst: the client won't take recordId alone as a findUnique key on
  // this table (its unique index is named), and refused every lookup
  const reading = await prisma.telemetryProcessed.findFirst({
    where: { recordId: id },
    include: {
      device: {
        select: { name: true, deviceCode: true, location: true },
      },
    },
  });

  // A hidden reading reads as missing, like one that was never stored
  const hidden =
    reading &&
    isHiddenAt(
      await periodsToHide(view, [reading.deviceId]),
      reading.deviceId,
      reading.observedAt,
    );
  if (!reading || hidden) {
    throw new NotFoundError("Reading not found");
  }

  return reading;
};

/**
 * Get latest readings
 */
export const getLatestReadings = async (
  deviceId?: string,
  limit: number = 10,
  view: ReadingView = "public",
) => {
  const periods = await periodsToHide(view, deviceId ? [deviceId] : undefined);
  const where = deviceId
    ? visibleReadingsOf(periods, deviceId)
    : outsidePeriods(periods);

  return await prisma.telemetryProcessed.findMany({
    where,
    orderBy: { observedAt: "desc" },
    take: limit,
    include: {
      device: {
        select: { name: true, deviceCode: true, location: true },
      },
    },
  });
};

/**
 * Get the most recent reading for a device (for activity check)
 */
export const getLatestReading = async (
  deviceId: string,
  view: ReadingView = "public",
) => {
  const periods = await periodsToHide(view, [deviceId]);
  return await prisma.telemetryProcessed.findFirst({
    where: visibleReadingsOf(periods, deviceId),
    orderBy: { observedAt: "desc" },
    select: { observedAt: true },
  });
};
