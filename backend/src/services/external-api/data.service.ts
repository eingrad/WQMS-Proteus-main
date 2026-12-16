import type { Prisma } from "@prisma/client";
import prisma from "../../config/database";
import type { ApiClientContext } from "../../middleware/apiKeyAuth";
import { ForbiddenError, NotFoundError } from "../../utils/errors";
import { getTimeSeriesData } from "../telemetry/operations/aggregation";
import {
  offlinePeriods,
  outsidePeriods,
  visibleReadingsOf,
} from "../offline-periods.service";
import {
  formatAveragePeriod,
  formatReading,
  formatStation,
} from "./format";
import { PUBLIC_PARAMETERS, type PublicParameter } from "./parameters";
import {
  encodeCursor,
  type AveragesQuery,
  type ReadingsQuery,
} from "./query";

/**
 * Database reads for the third-party data API. Every function takes the
 * caller's API client and only returns stations its key may read. Readings
 * inside a station's offline periods (offline-periods.service.ts) are never
 * returned: a station shown as offline has no new data here either.
 */

const STATION_SELECT = {
  id: true,
  deviceCode: true,
  name: true,
  location: true,
  latitude: true,
  longitude: true,
  status: true,
} as const satisfies Prisma.DeviceSelect;

/** A reading's public values and its non-"valid" validation flags. */
export const READING_SELECT = {
  recordId: true,
  observedAt: true,
  phValue: true,
  doValue: true,
  nh3nValue: true,
  codValue: true,
  bodValue: true,
  tssValue: true,
  tempValue: true,
  validationStatuses: {
    where: { status: { not: "valid" } },
    select: { parameter: true, status: true },
  },
} as const satisfies Prisma.TelemetryProcessedSelect;

const lastReadingAt = async (deviceId: string): Promise<Date | null> => {
  const periods = await offlinePeriods([deviceId]);
  const latest = await prisma.telemetryProcessed.findFirst({
    where: visibleReadingsOf(periods, deviceId),
    orderBy: { observedAt: "desc" },
    select: { observedAt: true },
  });
  return latest?.observedAt ?? null;
};

/**
 * The station with this code if the key may read it: 404 when there is no
 * such station, 403 when the key isn't allowed it.
 */
const findStation = async (client: ApiClientContext, code: string) => {
  const device = await prisma.device.findUnique({
    where: { deviceCode: code },
    select: STATION_SELECT,
  });
  if (!device) {
    throw new NotFoundError(`Station "${code}" not found`);
  }
  if (!client.allStations && !client.deviceIds.includes(device.id)) {
    throw new ForbiddenError(`This API key has no access to station "${code}"`);
  }
  return device;
};

/** Logged maintenance windows of a station that overlap [from, to]. */
const maintenanceWindows = (deviceId: string, from: Date, to: Date) =>
  prisma.maintenanceLog.findMany({
    where: {
      deviceId,
      deletedAt: null,
      startTime: { lte: to },
      endTime: { gte: from },
    },
    select: { startTime: true, endTime: true },
  });

/** GET /stations */
export const listStations = async (client: ApiClientContext) => {
  const devices = await prisma.device.findMany({
    where: client.allStations ? {} : { id: { in: client.deviceIds } },
    orderBy: { deviceCode: "asc" },
    select: STATION_SELECT,
  });
  const lastTimes = await Promise.all(devices.map((d) => lastReadingAt(d.id)));
  return devices.map((device, i) => formatStation(device, lastTimes[i]));
};

/** GET /stations/:code */
export const getStation = async (client: ApiClientContext, code: string) => {
  const device = await findStation(client, code);
  return formatStation(device, await lastReadingAt(device.id));
};

/** GET /stations/:code/readings/latest */
export const getLatestReading = async (
  client: ApiClientContext,
  code: string,
  parameters: readonly PublicParameter[],
) => {
  const device = await findStation(client, code);
  const periods = await offlinePeriods([device.id]);
  const row = await prisma.telemetryProcessed.findFirst({
    where: visibleReadingsOf(periods, device.id),
    orderBy: [{ observedAt: "desc" }, { recordId: "desc" }],
    select: READING_SELECT,
  });
  if (!row) return { station: device.deviceCode, reading: null };

  const windows = await maintenanceWindows(device.id, row.observedAt, row.observedAt);
  return {
    station: device.deviceCode,
    reading: formatReading(row, parameters, windows),
  };
};

/**
 * GET /stations/:code/readings: readings in [from, to), oldest first, one
 * page at a time. The cursor holds the last reading's (time, record ID), the
 * same order the page is sorted in, so pages never skip or repeat a reading.
 */
export const getReadings = async (
  client: ApiClientContext,
  code: string,
  query: ReadingsQuery,
) => {
  const device = await findStation(client, code);
  const { from, to, parameters, limit, cursor } = query;

  // Start the index range at the cursor's time; the OR then only has to
  // break the tie between readings stored for the same minute.
  const start = cursor && cursor.observedAt > from ? cursor.observedAt : from;
  const periods = await offlinePeriods([device.id]);
  const rows = await prisma.telemetryProcessed.findMany({
    where: {
      deviceId: device.id,
      observedAt: { gte: start, lt: to },
      ...(cursor && {
        OR: [
          { observedAt: { gt: cursor.observedAt } },
          { recordId: { gt: cursor.recordId } },
        ],
      }),
      ...(periods.length > 0 && { AND: [outsidePeriods(periods)] }),
    },
    orderBy: [{ observedAt: "asc" }, { recordId: "asc" }],
    take: limit + 1, // one more than the page: is there a next page?
    select: READING_SELECT,
  });

  const page = rows.slice(0, limit);
  const first = page[0];
  const last = page[page.length - 1];
  const windows = last
    ? await maintenanceWindows(device.id, first.observedAt, last.observedAt)
    : [];

  return {
    station: device.deviceCode,
    readings: page.map((row) => formatReading(row, parameters, windows)),
    nextCursor:
      rows.length > limit
        ? encodeCursor({ observedAt: last.observedAt, recordId: last.recordId })
        : null,
  };
};

/**
 * GET /stations/:code/averages: the dashboard's own hourly/daily averages
 * (getTimeSeriesData, cached in Redis), oldest first. Always asks for all
 * seven public parameters, whatever the caller wants back: they are the WQI's
 * inputs, and one query shape lets every caller share the cache.
 */
export const getAverages = async (
  client: ApiClientContext,
  code: string,
  query: AveragesQuery,
) => {
  const device = await findStation(client, code);
  const rows: Record<string, unknown>[] = await getTimeSeriesData({
    deviceId: device.id,
    startDate: query.from,
    endDate: query.to,
    interval: query.interval,
    parameters: PUBLIC_PARAMETERS.join(","),
  });

  return {
    station: device.deviceCode,
    periods: rows
      .map((row) => formatAveragePeriod(row, query.interval, query.parameters))
      .sort((a, b) => a.periodStart.localeCompare(b.periodStart)),
  };
};
