/**
 * Replay of a recorded reading file (the Proteus Sungai Melayu series in
 * prisma/demo-data/): each row is stored at the date and time it carries, so
 * the dashboard shows exactly the file's values, minute by minute.
 *
 * This module holds the parts with no database or Redis access (reading the
 * file, converting its Malaysian times, comparing stored readings with it) so
 * they can be unit-tested. The command that runs the replay is
 * src/scripts/replay.ts.
 */

/** The file's value columns, in file order, named as the dashboard names them. */
export const REPLAY_PARAMETERS = [
  "ph",
  "do",
  "nh3n",
  "cod",
  "bod",
  "tss",
  "temperature",
  "depth",
] as const;
export type ReplayParameter = (typeof REPLAY_PARAMETERS)[number];

/** The header the file must start with. */
export const REPLAY_HEADER = ["date", "time", ...REPLAY_PARAMETERS];

/**
 * The telemetry_processed column each file value goes into, with that
 * column's Decimal(precision, scale). A value with more decimals than the
 * scale would be rounded on the way in and no longer match the file, so the
 * file is checked against these before anything is stored.
 */
export const REPLAY_COLUMNS: Record<
  ReplayParameter,
  { field: string; precision: number; scale: number }
> = {
  ph: { field: "phValue", precision: 5, scale: 3 },
  do: { field: "doValue", precision: 6, scale: 3 },
  nh3n: { field: "nh3nValue", precision: 8, scale: 4 },
  cod: { field: "codValue", precision: 8, scale: 3 },
  bod: { field: "bodValue", precision: 8, scale: 3 },
  tss: { field: "tssValue", precision: 8, scale: 3 },
  temperature: { field: "tempValue", precision: 5, scale: 2 },
  depth: { field: "depthValue", precision: 7, scale: 3 },
};

/**
 * The other value columns of telemetry_processed. The file has no data for
 * them, so a stored reading only matches the file when they are empty.
 */
export const OTHER_VALUE_FIELDS = [
  "pressureValue",
  "pHmV",
  "TurbValue",
  "TRYPValue",
  "CDOMValue",
  "ORPValue",
  "nh4Value",
  "HDOValue",
  "HDOper",
  "CDOMtemp",
  "TRYPppb",
] as const;

export interface ReplayRow {
  /** The row's date and time (Malaysian time in the file), as an instant. */
  observedAt: Date;
  values: Record<ReplayParameter, number>;
}

/** Malaysia is UTC+8 all year (no daylight saving). */
const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

/** "2026-12-08", "00:00" in Malaysian time → the instant (2026-12-07T16:00Z). */
export const mytToUtc = (date: string, time: string): Date => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) {
    throw new Error(`"${date} ${time}" is not a date and time like 2026-12-08 00:00`);
  }
  const [y, mo, da, h, mi] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  const instant = new Date(Date.UTC(y, mo - 1, da, h, mi) - MYT_OFFSET_MS);
  // Date.UTC rolls 2026-02-30 over to March: reject anything that changed.
  if (formatMyt(instant) !== `${date} ${time}`) {
    throw new Error(`"${date} ${time}" is not a valid date and time`);
  }
  return instant;
};

/**
 * An instant as Malaysian date and time, "2026-12-08 00:00", with the
 * seconds ("2026-12-08 00:00:23") only when it is not a whole minute.
 */
export const formatMyt = (instant: Date): string => {
  const iso = new Date(instant.getTime() + MYT_OFFSET_MS).toISOString();
  const wholeMinute = iso.slice(16, 23) === ":00.000";
  return iso.slice(0, wholeMinute ? 16 : 19).replace("T", " ");
};

const NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * Read the replay file. Rejects, naming the line, anything that would make
 * the stored readings differ from the file: a wrong header, a missing or
 * non-numeric value, a value the database column would round or cannot hold,
 * a time that is not a whole minute, or rows out of order or repeated.
 */
export const parseReplayCsv = (text: string): ReplayRow[] => {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const header = (lines[0] ?? "").split(",").map((h) => h.trim());
  if (header.join(",") !== REPLAY_HEADER.join(",")) {
    throw new Error(
      `Line 1: the header must be "${REPLAY_HEADER.join(",")}", found "${lines[0]}"`,
    );
  }

  const rows: ReplayRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === "") continue;
    const lineNo = i + 1;
    const cells = line.split(",").map((c) => c.trim());
    if (cells.length !== REPLAY_HEADER.length) {
      throw new Error(
        `Line ${lineNo}: expected ${REPLAY_HEADER.length} values, found ${cells.length}`,
      );
    }

    let observedAt: Date;
    try {
      observedAt = mytToUtc(cells[0], cells[1]);
    } catch (err) {
      throw new Error(`Line ${lineNo}: ${(err as Error).message}`);
    }

    const values = {} as Record<ReplayParameter, number>;
    REPLAY_PARAMETERS.forEach((param, j) => {
      const cell = cells[j + 2];
      if (!NUMBER.test(cell)) {
        throw new Error(`Line ${lineNo}: ${param} "${cell}" is not a number`);
      }
      const { precision, scale } = REPLAY_COLUMNS[param];
      const decimals = cell.split(".")[1]?.length ?? 0;
      if (decimals > scale) {
        throw new Error(
          `Line ${lineNo}: ${param} ${cell} has ${decimals} decimals; the database keeps ${scale}`,
        );
      }
      const value = Number(cell);
      if (Math.abs(value) >= 10 ** (precision - scale)) {
        throw new Error(`Line ${lineNo}: ${param} ${cell} is too large for the database column`);
      }
      values[param] = value;
    });

    const previous = rows[rows.length - 1];
    if (previous && observedAt.getTime() <= previous.observedAt.getTime()) {
      throw new Error(
        `Line ${lineNo}: ${cells[0]} ${cells[1]} is not after the row before it; ` +
          "rows must be in time order with no repeats",
      );
    }
    rows.push({ observedAt, values });
  }

  if (rows.length === 0) throw new Error("The file has no readings");
  return rows;
};

/** Whether a stored value (a Prisma Decimal, number or null) equals the file's. */
export const sameValue = (stored: unknown, expected: number | null): boolean => {
  if (stored === null || stored === undefined) return expected === null;
  if (expected === null) return false;
  return Number(String(stored)) === expected;
};

/**
 * How a stored reading differs from the file row for the same instant: one
 * entry per differing column, an empty list for an exact match.
 */
export const differencesFromFile = (
  stored: Record<string, unknown>,
  row: ReplayRow | undefined,
): string[] => {
  if (!row) return ["the file has no reading at this time"];
  const diffs: string[] = [];
  for (const param of REPLAY_PARAMETERS) {
    const value = stored[REPLAY_COLUMNS[param].field];
    if (!sameValue(value, row.values[param])) {
      diffs.push(`${param} is ${value ?? "empty"}, file has ${row.values[param]}`);
    }
  }
  for (const field of OTHER_VALUE_FIELDS) {
    const value = stored[field];
    if (value !== null && value !== undefined) {
      diffs.push(`${field} is ${value}, file has none`);
    }
  }
  return diffs;
};

/** Number of rows whose time has come (rows are in time order). */
export const countDue = (rows: ReplayRow[], now: number): number => {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].observedAt.getTime() <= now) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
