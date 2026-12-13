import { expectedReadingsForInterval } from "../telemetry/aggregation/parameter-cadence";
import {
  PUBLIC_PARAMETERS,
  READING_FIELDS,
  WQI,
  type PublicParameter,
} from "./parameters";
import type { AveragesInterval } from "./query";

/**
 * Database rows → the third-party API's JSON. No database access here, so
 * everything can be unit-tested. Times are ISO 8601 in UTC.
 */

/** A stored number (Prisma Decimal, bigint, string) as a number; null stays null. */
export const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") {
    const n = Number(value);
    return value.trim() !== "" && Number.isFinite(n) ? n : null;
  }
  const decimal = value as { toNumber?: () => number };
  if (typeof decimal.toNumber === "function") return decimal.toNumber();
  return null;
};

// ─── Stations ───────────────────────────────────────────────────────────────

export interface StationRow {
  deviceCode: string;
  name: string;
  location: string;
  latitude: unknown;
  longitude: unknown;
  status: string;
}

export const formatStation = (device: StationRow, lastReadingAt: Date | null) => ({
  code: device.deviceCode,
  name: device.name,
  location: device.location,
  latitude: toNumber(device.latitude),
  longitude: toNumber(device.longitude),
  status: device.status,
  lastReadingAt: lastReadingAt ? lastReadingAt.toISOString() : null,
});

// ─── 1-minute readings ──────────────────────────────────────────────────────

type ReadingField = (typeof READING_FIELDS)[PublicParameter];

export type ReadingRow = {
  recordId: string;
  observedAt: Date;
  /** validation_status rows of the reading, "valid" ones left out. */
  validationStatuses: { parameter: string; status: string }[];
} & Record<ReadingField, unknown>;

export interface MaintenanceWindow {
  startTime: Date;
  endTime: Date;
}

/**
 * One reading. `id` is the reading's own ID: two readings can share a time
 * (a message the station sent twice), so it tells them apart when a period
 * is fetched again.
 *
 * `flags` names each parameter whose value should not be taken at face value:
 * "maintenance" for every parameter while the station was in a logged
 * maintenance window, otherwise its validation_status: set at ingestion (e.g.
 * "exceeding_range", outside what the instrument can measure) or by staff
 * through Data Validation (e.g. "out_of_range", "maintenance").
 */
export const formatReading = (
  row: ReadingRow,
  parameters: readonly PublicParameter[],
  maintenance: readonly MaintenanceWindow[],
) => {
  const t = row.observedAt.getTime();
  const inMaintenance = maintenance.some(
    (w) => w.startTime.getTime() <= t && t <= w.endTime.getTime(),
  );

  const values: Record<string, number | null> = {};
  const flags: Record<string, string> = {};
  for (const p of parameters) {
    values[p] = toNumber(row[READING_FIELDS[p]]);
    if (inMaintenance) flags[p] = "maintenance";
  }
  for (const { parameter, status } of row.validationStatuses) {
    const wanted = (parameters as readonly string[]).includes(parameter);
    if (wanted && status !== "valid" && !(parameter in flags)) {
      flags[parameter] = status;
    }
  }

  return { id: row.recordId, observedAt: row.observedAt.toISOString(), values, flags };
};

// ─── Hourly and daily averages ──────────────────────────────────────────────

const PERIOD_MS: Record<AveragesInterval, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
};

/** Malaysia is UTC+8 all year (no daylight saving). */
const MALAYSIA_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * An average needs this share of the expected readings to be valid: the DOE
 * 75% data-capture rule, as in the reports (report.service.ts).
 */
const VALID_CAPTURE_PCT = 75;

export type AverageStatus = "valid" | "insufficient_data" | "maintenance";

export interface AverageValue {
  avg: number | null;
  min: number | null;
  max: number | null;
  readings: number;
  capturePct: number;
  status: AverageStatus;
}

export interface AveragePeriod {
  periodStart: string;
  periodEnd: string;
  /** Daily averages only: the Malaysian date the period covers. */
  date?: string;
  values: Record<string, AverageValue>;
  wqi?: { value: number; class: string | null; status: string | null } | null;
}

/**
 * One period from getTimeSeriesData (which must have been asked for all seven
 * public parameters). Matches the reports: a parameter with any reading in
 * maintenance (a logged window, or a staff flag) is "maintenance" and its
 * values are withheld; below 75% of the expected readings it is
 * "insufficient_data". The WQI is given only when all seven are "valid".
 */
export const formatAveragePeriod = (
  row: Record<string, unknown>,
  interval: AveragesInterval,
  parameters: readonly string[],
): AveragePeriod => {
  const start = new Date(String(row.bucket));
  const intervalSeconds = PERIOD_MS[interval] / 1000;

  const values: Record<string, AverageValue> = {};
  let allValid = true;
  for (const p of PUBLIC_PARAMETERS) {
    const readings = toNumber(row[`${p}_count`]) ?? 0;
    const expected = expectedReadingsForInterval(p, intervalSeconds);
    const capture = expected > 0 ? (readings / expected) * 100 : 0;
    const inMaintenance = (toNumber(row[`${p}_maintenance_count`]) ?? 0) > 0;
    const status: AverageStatus = inMaintenance
      ? "maintenance"
      : capture >= VALID_CAPTURE_PCT
        ? "valid"
        : "insufficient_data";
    if (status !== "valid") allValid = false;

    if (!parameters.includes(p)) continue;
    values[p] = {
      avg: inMaintenance ? null : toNumber(row[`${p}_avg`]),
      min: inMaintenance ? null : toNumber(row[`${p}_min`]),
      max: inMaintenance ? null : toNumber(row[`${p}_max`]),
      readings,
      capturePct: Math.round(capture * 10) / 10,
      status,
    };
  }

  const wqi = allValid ? toNumber(row.wqi_avg) : null;
  return {
    periodStart: start.toISOString(),
    periodEnd: new Date(start.getTime() + PERIOD_MS[interval]).toISOString(),
    // Daily periods run midnight to midnight, Malaysian time.
    ...(interval === "24h" && {
      date: new Date(start.getTime() + MALAYSIA_UTC_OFFSET_MS)
        .toISOString()
        .slice(0, 10),
    }),
    values,
    ...(parameters.includes(WQI) && {
      wqi:
        wqi === null
          ? null
          : {
              value: wqi,
              class: (row.wqi_class as string | null) ?? null,
              status: (row.wqi_status as string | null) ?? null,
            },
    }),
  };
};
