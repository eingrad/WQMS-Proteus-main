import { z } from "zod";
import { ValidationError } from "../../utils/errors";
import { PUBLIC_PARAMETERS, WQI } from "./parameters";

/**
 * Query-string checks for the third-party data API. Times must carry a time
 * zone, unknown query parameters are refused (so a misspelt one doesn't go
 * unnoticed), and readings are paged with an opaque cursor.
 */

/** Most readings in one page. */
export const MAX_PAGE_SIZE = 1000;

/**
 * Longest from–to span of one averages request: a month of hourly averages,
 * a year of daily ones. Readings need no limit: they come in pages.
 */
export const MAX_AVERAGES_SPAN_DAYS = { "1h": 31, "24h": 366 } as const;
export type AveragesInterval = keyof typeof MAX_AVERAGES_SPAN_DAYS;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * ISO 8601 date and time with a time zone: 2026-12-01T00:00:00Z or
 * 2026-12-01T08:00:00+08:00. Seconds and fractions of a second are optional.
 */
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:(Z)|([+-])(\d{2}):(\d{2}))$/;

/**
 * A from/to value as a Date, or null unless it is a real date and time with a
 * time zone. Checked field by field: Date itself accepts 30 February (it rolls
 * over into March) and 24:00. A "+" in a query string arrives as a space
 * unless it was sent as %2B, so "…T08:00:00 08:00" is read as "+08:00".
 */
export const parseTimestamp = (raw: string): Date | null => {
  const value = raw.trim().toUpperCase().replace(/ (\d{2}:\d{2})$/, "+$1");
  const m = TIMESTAMP_PATTERN.exec(value);
  if (!m) return null;

  const [, y, mo, d, h, mi, s = "0", fraction = "", utc, sign, oh, om] = m;
  const [year, month, day] = [Number(y), Number(mo), Number(d)];
  const [hour, minute, second] = [Number(h), Number(mi), Number(s)];
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (
    year < 1970 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  let offsetMinutes = 0;
  if (!utc) {
    const [offsetHours, offsetMins] = [Number(oh), Number(om)];
    if (offsetHours > 14 || offsetMins > 59) return null;
    offsetMinutes = (sign === "-" ? -1 : 1) * (offsetHours * 60 + offsetMins);
  }

  const ms = Number(fraction.padEnd(3, "0").slice(0, 3));
  return new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, ms) -
      offsetMinutes * 60 * 1000,
  );
};

// ─── Readings cursor ────────────────────────────────────────────────────────

/** Where a page of readings ended: its last reading's time and record ID. */
export interface ReadingsCursor {
  observedAt: Date;
  recordId: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const encodeCursor = ({ observedAt, recordId }: ReadingsCursor): string =>
  Buffer.from(`${observedAt.toISOString()}|${recordId}`, "utf8").toString(
    "base64url",
  );

/** The cursor's position, or null if it wasn't made by encodeCursor. */
export const decodeCursor = (value: string): ReadingsCursor | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const parts = Buffer.from(value, "base64url").toString("utf8").split("|");
  if (parts.length !== 2) return null;
  const [iso, recordId] = parts;
  if (!UUID_PATTERN.test(recordId)) return null;
  const observedAt = new Date(iso);
  if (Number.isNaN(observedAt.getTime()) || observedAt.toISOString() !== iso) {
    return null;
  }
  return { observedAt, recordId };
};

// ─── Query parameters ───────────────────────────────────────────────────────

/** A query value must be one string: repeating a parameter makes an array. */
const singleValue = () =>
  z.string({
    error: (issue) =>
      issue.input === undefined ? "is required" : "must be given only once",
  });

const timestampParam = () =>
  singleValue().transform((raw, ctx) => {
    const date = parseTimestamp(raw);
    if (!date) {
      ctx.addIssue({
        code: "custom",
        message:
          "must be a date and time with a time zone, e.g. 2026-12-01T00:00:00+08:00 or 2026-11-30T16:00:00Z",
      });
      return z.NEVER;
    }
    return date;
  });

/**
 * Comma-separated parameter codes, e.g. "ph,do". Absent: all of them. Given
 * back in the API's own order, without repeats.
 */
const parametersParam = <T extends string>(allowed: readonly T[]) =>
  singleValue()
    .optional()
    .transform((raw, ctx): T[] => {
      if (raw === undefined) return [...allowed];
      const requested = raw
        .split(",")
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);
      const unknown = requested.filter((p) => !(allowed as readonly string[]).includes(p));
      if (requested.length === 0 || unknown.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `${unknown.length > 0 ? `unknown parameter "${unknown[0]}"; ` : ""}use any of ${allowed.join(", ")}`,
        });
        return z.NEVER;
      }
      return allowed.filter((p) => requested.includes(p));
    });

const limitParam = () =>
  singleValue()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined) return MAX_PAGE_SIZE;
      const limit = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
      if (!(limit >= 1 && limit <= MAX_PAGE_SIZE)) {
        ctx.addIssue({
          code: "custom",
          message: `must be a whole number from 1 to ${MAX_PAGE_SIZE}`,
        });
        return z.NEVER;
      }
      return limit;
    });

const cursorParam = () =>
  singleValue()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined) return undefined;
      const cursor = decodeCursor(raw.trim());
      if (!cursor) {
        ctx.addIssue({
          code: "custom",
          message: "is not a nextCursor value from this API",
        });
        return z.NEVER;
      }
      return cursor;
    });

/** Refuses query parameters the endpoint doesn't know. */
const strictQuery = <T extends z.ZodRawShape>(shape: T) =>
  z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `unknown query parameter${issue.keys.length > 1 ? "s" : ""} ${issue.keys.join(", ")}`
        : undefined,
  });

const fromBeforeTo = (
  q: { from: Date; to: Date },
  ctx: z.RefinementCtx,
): boolean => {
  if (q.from.getTime() < q.to.getTime()) return true;
  ctx.addIssue({ code: "custom", path: ["to"], message: "must be later than from" });
  return false;
};

/** GET /stations/:code/readings/latest */
export const latestQuerySchema = strictQuery({
  parameters: parametersParam(PUBLIC_PARAMETERS),
});

/** GET /stations/:code/readings */
export const readingsQuerySchema = strictQuery({
  from: timestampParam(),
  to: timestampParam(),
  parameters: parametersParam(PUBLIC_PARAMETERS),
  limit: limitParam(),
  cursor: cursorParam(),
}).superRefine((q, ctx) => {
  fromBeforeTo(q, ctx);
});

/** GET /stations/:code/averages */
export const averagesQuerySchema = strictQuery({
  interval: z
    .enum(["1h", "24h"], { error: 'must be "1h" (hourly) or "24h" (daily)' })
    .default("1h"),
  from: timestampParam(),
  to: timestampParam(),
  parameters: parametersParam([...PUBLIC_PARAMETERS, WQI] as const),
}).superRefine((q, ctx) => {
  if (!fromBeforeTo(q, ctx)) return;
  const maxDays = MAX_AVERAGES_SPAN_DAYS[q.interval];
  if (q.to.getTime() - q.from.getTime() > maxDays * DAY_MS) {
    ctx.addIssue({
      code: "custom",
      path: ["to"],
      message: `must be at most ${maxDays} days after from for interval ${q.interval}`,
    });
  }
});

export type LatestQuery = z.output<typeof latestQuerySchema>;
export type ReadingsQuery = z.output<typeof readingsQuerySchema>;
export type AveragesQuery = z.output<typeof averagesQuerySchema>;

/** A 400 listing what is wrong with the query string, field by field. */
export class QueryValidationError extends ValidationError {
  constructor(public readonly details: { field: string; message: string }[]) {
    super(details.map((d) => `${d.field}: ${d.message}`).join("; "));
  }
}

/** The parsed query, or a QueryValidationError. */
export const parseQuery = <S extends z.ZodType>(
  schema: S,
  query: unknown,
): z.output<S> => {
  const result = schema.safeParse(query);
  if (!result.success) {
    throw new QueryValidationError(
      result.error.issues.map((issue) => ({
        field: issue.path.join(".") || "query",
        message: issue.message,
      })),
    );
  }
  return result.data;
};
