/**
 * Replays the recorded readings in prisma/demo-data/ (Proteus, Kampung Sungai
 * Melayu, one per minute) into a station on the file's own clock: every
 * reading whose date and time has passed is stored, and each later one is
 * stored when its minute comes, so the dashboard shows exactly the file's
 * values at exactly the file's times. See DEPLOY.md, "Replaying recorded
 * readings".
 *
 *   run            Store the readings due so far, then each next one at its
 *                  time, refreshing the live cards. Never changes or deletes
 *                  a stored reading: a minute that already holds one (the
 *                  sensor's own, or a value edited on the Data Validation
 *                  page) is left as it is and reported, since the dashboard
 *                  does not tally there. Hourly, it stores any minute that
 *                  has gone missing, e.g. after "clear --yes".
 *   check          Compare the station's readings with the file, minute by
 *                  minute. Exit code 0 when they tally exactly.
 *   clear [--yes]  Delete the station's readings in the file's period
 *                  (without --yes, only says how many there are).
 *
 * Production: node dist/scripts/replay.js <command>  (the "replay" service)
 * Development: npx ts-node src/scripts/replay.ts <command>
 *
 * Settings (environment): REPLAY_DEVICE_CODE, the station's code (falls back
 * to SEED_DEVICE_CODE, then to the only station); REPLAY_CSV, another file in
 * the same format; DATABASE_URL; REDIS_HOST, REDIS_PORT, REDIS_PASSWORD.
 *
 * Readings are stored as given: no sensor calibration, no DO or NH₃-N
 * recalculation, no alerts, data quality "valid".
 */
import "dotenv/config";
import fs from "fs";
import path from "path";
import Redis from "ioredis";
import { Prisma } from "@prisma/client";
import prisma from "../config/database";
import {
  MINUTE_MS,
  REPLAY_COLUMNS,
  REPLAY_PARAMETERS,
  ReplayRow,
  countDue,
  differencesFromFile,
  formatMyt,
  parseReplayCsv,
} from "../services/replay/replay-data";

const CSV_PATH =
  process.env.REPLAY_CSV ||
  path.resolve(__dirname, "../../prisma/demo-data/proteus-sungai-melayu.csv");

/** Live-card cache entry lifetime, as the MQTT subscriber sets it. */
const LIVE_TTL_SECONDS = 90;
/** How often the whole period so far is checked again for missing minutes. */
const FULL_PASS_MS = 60 * 60 * 1000;
const RETRY_MS = 30 * 1000;
const INSERT_BATCH = 5000;
const LIST_LIMIT = 10;

const print = (message: string) => console.log(message);
const log = (message: string) =>
  console.log(`[${formatMyt(new Date())} MYT] ${message}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (n: number, word: string) =>
  `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/** Every value column, so a stored reading can be compared with the file. */
const READING_SELECT = {
  recordId: true,
  observedAt: true,
  phValue: true,
  doValue: true,
  nh3nValue: true,
  codValue: true,
  bodValue: true,
  tssValue: true,
  tempValue: true,
  depthValue: true,
  pressureValue: true,
  pHmV: true,
  TurbValue: true,
  TRYPValue: true,
  CDOMValue: true,
  ORPValue: true,
  nh4Value: true,
  HDOValue: true,
  HDOper: true,
  CDOMtemp: true,
  TRYPppb: true,
} satisfies Prisma.TelemetryProcessedSelect;

type StoredReading = Prisma.TelemetryProcessedGetPayload<{
  select: typeof READING_SELECT;
}>;

interface Context {
  rows: ReplayRow[];
  byTime: Map<number, ReplayRow>;
  station: { id: string; deviceCode: string; name: string };
  /** The file's period: from its first reading up to the end of its last minute. */
  start: Date;
  end: Date;
}

const stationLabel = (ctx: Context) =>
  `${ctx.station.deviceCode} (${ctx.station.name})`;

const resolveStation = async () => {
  const code = process.env.REPLAY_DEVICE_CODE || process.env.SEED_DEVICE_CODE;
  const stations = await prisma.device.findMany({
    select: { id: true, deviceCode: true, name: true },
    orderBy: { deviceCode: "asc" },
  });
  const list =
    stations.map((s) => `${s.deviceCode} (${s.name})`).join(", ") || "none";
  if (code) {
    const station = stations.find((s) => s.deviceCode === code);
    if (!station) throw new Error(`No station has the code ${code}. Stations: ${list}`);
    return station;
  }
  if (stations.length === 1) return stations[0];
  throw new Error(`Set REPLAY_DEVICE_CODE to the station's code. Stations: ${list}`);
};

const loadContext = async (): Promise<Context> => {
  const rows = parseReplayCsv(fs.readFileSync(CSV_PATH, "utf8"));
  const station = await resolveStation();
  return {
    rows,
    byTime: new Map(rows.map((r) => [r.observedAt.getTime(), r])),
    station,
    start: rows[0].observedAt,
    end: new Date(rows[rows.length - 1].observedAt.getTime() + MINUTE_MS),
  };
};

const storedReadings = (ctx: Context, from: Date, to: Date) =>
  prisma.telemetryProcessed.findMany({
    where: { deviceId: ctx.station.id, observedAt: { gte: from, lt: to } },
    select: READING_SELECT,
    orderBy: { observedAt: "asc" },
  });

/** Stored readings that are not exactly the file's reading for their time. */
const notFromFile = (ctx: Context, stored: StoredReading[]) =>
  stored.flatMap((reading) => {
    const diffs = differencesFromFile(
      reading,
      ctx.byTime.get(reading.observedAt.getTime()),
    );
    return diffs.length ? [{ observedAt: reading.observedAt, diffs }] : [];
  });

const describe = (problem: { observedAt: Date; diffs: string[] }) =>
  `${formatMyt(problem.observedAt)}: ${problem.diffs.join("; ")}`;

const toRecord = (
  stationId: string,
  row: ReplayRow,
): Prisma.TelemetryProcessedCreateManyInput =>
  ({
    deviceId: stationId,
    observedAt: row.observedAt,
    dataQuality: "valid",
    ...Object.fromEntries(
      REPLAY_PARAMETERS.map((p) => [REPLAY_COLUMNS[p].field, row.values[p]]),
    ),
  }) as Prisma.TelemetryProcessedCreateManyInput;

/**
 * Store the rows whose minute holds no reading yet. A minute that already
 * holds one is left alone, so a minute never ends up with two readings.
 */
const storeRows = async (ctx: Context, rows: ReplayRow[]) => {
  const from = rows[0].observedAt;
  const to = new Date(rows[rows.length - 1].observedAt.getTime() + MINUTE_MS);
  const stored = await storedReadings(ctx, from, to);
  const takenMinutes = new Set(
    stored.map((r) => Math.floor(r.observedAt.getTime() / MINUTE_MS)),
  );
  const missing = rows.filter(
    (r) => !takenMinutes.has(r.observedAt.getTime() / MINUTE_MS),
  );
  for (let i = 0; i < missing.length; i += INSERT_BATCH) {
    await prisma.telemetryProcessed.createMany({
      data: missing
        .slice(i, i + INSERT_BATCH)
        .map((row) => toRecord(ctx.station.id, row)),
    });
  }
  return { added: missing.length, others: notFromFile(ctx, stored) };
};

// ── Live cards ──────────────────────────────────────────────────────────────
// The dashboard's live cards read the latest reading from Redis, where the
// MQTT subscriber puts each sensor message (falling back to the newest stored
// reading when Redis has none). Same key, shape and lifetime here.

let redis: Redis | null = null;
let lastRedisWarning = 0;

const liveCache = (): Redis => {
  if (!redis) {
    redis = new Redis({
      host: process.env.REDIS_HOST || "localhost",
      port: parseInt(process.env.REDIS_PORT || "6379", 10),
      password: process.env.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => Math.min(times * 1000, 10_000),
    });
    redis.on("error", () => {}); // reported where a write fails
  }
  return redis;
};

const liveKey = (ctx: Context) => `live:realtime:${ctx.station.id}`;

const updateLiveCards = async (ctx: Context, row: ReplayRow) => {
  const at = row.observedAt.toISOString();
  const readings = Object.fromEntries(
    REPLAY_PARAMETERS.map((p) => [p, { value: row.values[p], at }]),
  );
  try {
    await liveCache().set(
      liveKey(ctx),
      JSON.stringify({ timestamp: at, deviceId: ctx.station.id, readings }),
      "EX",
      LIVE_TTL_SECONDS,
    );
  } catch (err) {
    if (Date.now() - lastRedisWarning > 10 * MINUTE_MS) {
      lastRedisWarning = Date.now();
      log(
        `Could not update the live cards in Redis (${(err as Error).message}). ` +
          "Readings are still stored; the cards show the newest stored one.",
      );
    }
  }
};

const summarise = (row: ReplayRow) =>
  REPLAY_PARAMETERS.map((p) => `${p} ${row.values[p]}`).join(", ");

// ── Commands ────────────────────────────────────────────────────────────────

const run = async (ctx: Context) => {
  const last = ctx.rows[ctx.rows.length - 1];
  log(
    `Replaying ${plural(ctx.rows.length, "reading")} from ${path.basename(CSV_PATH)} ` +
      `into station ${stationLabel(ctx)}: ${formatMyt(ctx.start)} to ` +
      `${formatMyt(last.observedAt)} (Malaysian time).`,
  );

  let storedUpTo = 0; // rows[0 .. storedUpTo) are known to be stored
  let lastFullPass = 0;
  let finished = false;
  for (;;) {
    const now = Date.now();
    const due = countDue(ctx.rows, now);
    // At start and then hourly, go over the whole period so far: stores any
    // minute that is missing (never stored, or deleted since) and reports
    // the readings that are not the file's.
    const fullPass = now - lastFullPass >= FULL_PASS_MS;
    const from = fullPass ? 0 : storedUpTo;

    if (due > from) {
      try {
        const { added, others } = await storeRows(ctx, ctx.rows.slice(from, due));
        const latest = ctx.rows[due - 1];
        await updateLiveCards(ctx, latest);
        if (others.length) {
          log(
            `Not tallying: the station holds ${plural(others.length, "reading")} in the ` +
              `file's period that ${others.length === 1 ? "is" : "are"} not the file's, ` +
              `from ${formatMyt(others[0].observedAt)} to ` +
              `${formatMyt(others[others.length - 1].observedAt)} (first: ${describe(others[0])}). ` +
              "Their minutes were left as they are. To replace them with the file's, delete " +
              'them with "clear --yes" (DEPLOY.md, "Replaying recorded readings"); this ' +
              "service then stores the file's readings within the hour.",
          );
        }
        if (added > 1 || (added === 1 && fullPass)) {
          log(`Stored ${plural(added, "reading")}, up to ${formatMyt(latest.observedAt)}.`);
        } else if (added === 1 && latest.observedAt.getTime() % FULL_PASS_MS === 0) {
          log(`On time: stored ${formatMyt(latest.observedAt)} (${summarise(latest)}).`);
        }
        storedUpTo = due;
        if (fullPass) lastFullPass = now;
      } catch (err) {
        log(`Could not store readings (${(err as Error).message}). Retrying in 30 s.`);
        await sleep(RETRY_MS);
        continue;
      }
    }

    if (due === ctx.rows.length) {
      if (!finished) {
        finished = true;
        log(
          `All ${plural(ctx.rows.length, "reading")} are stored; the file ends at ` +
            `${formatMyt(last.observedAt)}. From now on this only checks hourly that ` +
            "they are all still there. The replay service can be stopped (DEPLOY.md).",
        );
      }
      await sleep(Math.max(1000, lastFullPass + FULL_PASS_MS - Date.now()));
      continue;
    }
    const nextAt = ctx.rows[due].observedAt.getTime();
    await sleep(Math.max(0, Math.min(nextAt - Date.now(), MINUTE_MS)));
  }
};

const check = async (ctx: Context): Promise<boolean> => {
  const now = Date.now();
  const due = countDue(ctx.rows, now);
  const last = ctx.rows[ctx.rows.length - 1];

  print(`File:    ${CSV_PATH}`);
  print(
    `         ${plural(ctx.rows.length, "reading")}, ${formatMyt(ctx.start)} to ` +
      `${formatMyt(last.observedAt)} (Malaysian time)`,
  );
  print(
    due === 0
      ? "         none is due yet"
      : `         ${plural(due, "reading")} due by now (up to ${formatMyt(ctx.rows[due - 1].observedAt)}), ` +
          `${plural(ctx.rows.length - due, "reading")} still to come`,
  );
  print(`Station: ${stationLabel(ctx)}`);

  const stored = await storedReadings(ctx, ctx.start, ctx.end);
  const others = notFromFile(ctx, stored);
  const storedTimes = new Set(stored.map((r) => r.observedAt.getTime()));
  const missing = ctx.rows
    .slice(0, due)
    .filter((r) => !storedTimes.has(r.observedAt.getTime()));
  const early = stored.filter((r) => r.observedAt.getTime() > now);
  const matching = stored.length - others.length;
  const flagged = await prisma.validationStatus.count({
    where: {
      status: { not: "valid" },
      telemetryProcessed: {
        deviceId: ctx.station.id,
        observedAt: { gte: ctx.start, lt: ctx.end },
      },
    },
  });
  const maintenance = await prisma.maintenanceLog.findMany({
    where: {
      deviceId: ctx.station.id,
      deletedAt: null,
      startTime: { lt: ctx.end },
      endTime: { gte: ctx.start },
    },
    select: { startTime: true, endTime: true, reason: true },
    orderBy: { startTime: "asc" },
  });

  print(
    `Stored:  ${plural(stored.length, "reading")} in the file's period, ` +
      `${matching.toLocaleString("en-US")} of them exactly the file's`,
  );

  const problems: string[] = [];
  const listed = (items: string[]) =>
    items.slice(0, LIST_LIMIT).map((s) => `           ${s}`).join("\n") +
    (items.length > LIST_LIMIT ? `\n           … and ${items.length - LIST_LIMIT} more` : "");
  if (others.length) {
    problems.push(
      `${plural(others.length, "stored reading")} not the file's:\n` +
        listed(others.map(describe)),
    );
  }
  if (missing.length) {
    problems.push(
      `${plural(missing.length, "minute")} due but not stored:\n` +
        listed(missing.map((r) => formatMyt(r.observedAt))),
    );
  }
  if (early.length) {
    problems.push(
      `${plural(early.length, "reading")} stored ahead of time ` +
        `(from ${formatMyt(early[0].observedAt)}); the dashboard would take these as the latest`,
    );
  }
  if (flagged) {
    problems.push(
      `${plural(flagged, "validation flag")} other than "valid" on readings in the period ` +
        "(Data Validation page); flagged values can be hidden or marked on the dashboard",
    );
  }
  if (maintenance.length) {
    problems.push(
      `${plural(maintenance.length, "maintenance window")} in the period; readings in them ` +
        "show as maintenance:\n" +
        listed(
          maintenance.map(
            (m) =>
              `${formatMyt(m.startTime)} to ${formatMyt(m.endTime)}` +
              (m.reason ? ` (${m.reason})` : ""),
          ),
        ),
    );
  }

  if (problems.length === 0) {
    print(
      due === 0
        ? "RESULT:  TALLY OK. Nothing is stored yet and nothing is due yet."
        : `RESULT:  TALLY OK. Every minute from ${formatMyt(ctx.start)} to ` +
            `${formatMyt(ctx.rows[due - 1].observedAt)} (${plural(due, "reading")}) ` +
            "is stored once, with exactly the file's values.",
    );
    return true;
  }
  print("RESULT:  NOT TALLY.");
  problems.forEach((p) => print(`  - ${p}`));
  return false;
};

const clear = async (ctx: Context, confirmed: boolean) => {
  const where = {
    deviceId: ctx.station.id,
    observedAt: { gte: ctx.start, lt: ctx.end },
  };
  const count = await prisma.telemetryProcessed.count({ where });
  const period =
    `${formatMyt(ctx.start)} to ${formatMyt(ctx.rows[ctx.rows.length - 1].observedAt)} ` +
    "(Malaysian time)";
  print(`Station ${stationLabel(ctx)} holds ${plural(count, "reading")} from ${period}.`);
  if (count === 0) return;
  if (!confirmed) {
    print(
      "Nothing was deleted. To delete them, run this command again with --yes.\n" +
        "To remove replayed readings for good, stop the replay service first: while it\n" +
        "runs it puts the file's readings back within the hour.",
    );
    return;
  }
  // Validation statuses point at the readings and would block the delete.
  // Alert history and approval requests keep their rows (their link is
  // cleared by the database).
  const [statuses, readings] = await prisma.$transaction([
    prisma.$executeRaw`
      DELETE FROM validation_status vs
      USING telemetry_processed tp
      WHERE vs.record_id = tp.record_id
        AND tp.device_id = ${ctx.station.id}::uuid
        AND tp.observed_at >= ${ctx.start}
        AND tp.observed_at < ${ctx.end}`,
    prisma.telemetryProcessed.deleteMany({ where }),
  ]);
  try {
    await liveCache().del(liveKey(ctx));
  } catch {
    // The live-card entry expires by itself within 90 seconds.
  }
  print(
    `Deleted ${plural(readings.count, "reading")}` +
      (statuses ? ` and ${plural(statuses, "validation status")}` : "") +
      ".",
  );
};

const COMMANDS = ["run", "check", "clear"];

const main = async () => {
  const [command = "run", ...args] = process.argv.slice(2);
  if (!COMMANDS.includes(command)) {
    print(`Unknown command "${command}". Commands: run, check, clear [--yes].`);
    process.exitCode = 2;
    return;
  }
  const ctx = await loadContext();
  if (command === "check") process.exitCode = (await check(ctx)) ? 0 : 1;
  else if (command === "clear") await clear(ctx, args.includes("--yes"));
  else await run(ctx);
};

const shutdown = async () => {
  await prisma.$disconnect().catch(() => {});
  redis?.disconnect();
};

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    log("Stopping.");
    await shutdown();
    process.exit(0);
  });
}

main()
  .catch((err) => {
    console.error(`Error: ${(err as Error).message}`);
    process.exitCode = 1;
  })
  .finally(shutdown);
