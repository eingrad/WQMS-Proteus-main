/**
 * "Show as offline" (services/offline-periods.service.ts) with the database
 * and Redis mocked: the filters every read uses, the SQL builders' extra
 * condition, the admin-only switch (/api/devices/:id/offline and /online),
 * live values, device status and the paused alerts. The real queries were
 * checked by hand against PostgreSQL, as each role, before and after a switch.
 */
jest.mock("../src/config/database", () => ({
  __esModule: true,
  default: {
    device: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    deviceOfflinePeriod: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    telemetryProcessed: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    alertThreshold: { findMany: jest.fn() },
    user: { findUnique: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  },
}));
jest.mock("../src/config/logger", () => ({
  __esModule: true,
  default: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    http: jest.fn(),
    debug: jest.fn(),
    log: jest.fn(),
  },
}));
jest.mock("../src/services/redis.service", () => ({
  __esModule: true,
  default: { isRedisAvailable: jest.fn(() => true), get: jest.fn(), setWithTTL: jest.fn() },
}));

// utils/jwt.ts refuses to load without these, so set them before requiring it.
process.env.JWT_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";

import express from "express";
import request from "supertest";
import prisma from "../src/config/database";
import redis from "../src/services/redis.service";
import {
  isHiddenAt,
  notInOfflinePeriodSql,
  openPeriodOf,
  outsidePeriods,
  periodsTag,
  readingViewFor,
  visibleReadingsOf,
  type OfflinePeriod,
} from "../src/services/offline-periods.service";
import {
  buildMovingAverageQuery,
  buildRegularAggregationQuery,
} from "../src/services/telemetry/aggregation/query-builder";
import { batchEvaluateParameters } from "../src/services/alert-evaluation.service";
import { errorHandler } from "../src/middleware/errorHandler";

/* eslint-disable @typescript-eslint/no-require-imports */
const { generateAccessToken } = require("../src/utils/jwt") as typeof import("../src/utils/jwt");
const deviceRoutes = (require("../src/routes/device.routes") as typeof import("../src/routes/device.routes")).default;
const telemetryRoutes = (require("../src/routes/telemetry.routes") as typeof import("../src/routes/telemetry.routes")).default;
const liveRoutes = (require("../src/routes/liveData.routes") as typeof import("../src/routes/liveData.routes")).default;
/* eslint-enable @typescript-eslint/no-require-imports */

const db = prisma as unknown as {
  device: { findUnique: jest.Mock };
  deviceOfflinePeriod: {
    findMany: jest.Mock;
    findFirst: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
  };
  telemetryProcessed: { findFirst: jest.Mock };
  alertThreshold: { findMany: jest.Mock };
  user: { findUnique: jest.Mock };
  auditLog: { create: jest.Mock };
  $transaction: jest.Mock;
  $queryRaw: jest.Mock;
};
const cache = redis as unknown as { get: jest.Mock };

const app = express();
app.use(express.json());
app.use("/api/devices", deviceRoutes);
app.use("/api/sensors", telemetryRoutes);
app.use("/api/live", liveRoutes);
app.use(errorHandler);

const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const tokenFor = (role: string) =>
  `Bearer ${generateAccessToken({ userId: ADMIN_ID, email: `${role}@example.com`, role })}`;
const ADMIN = tokenFor("admin");
const NOT_ADMIN = ["mbip_admin", "qa_qc", "technician", "user"];

const STATION = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const T = (iso: string) => new Date(iso);

/** An open period from 10:00 and a closed one from 06:00 to 07:00 (UTC). */
const OPEN: OfflinePeriod = { deviceId: STATION, startedAt: T("2026-12-16T10:00:00Z"), endedAt: null };
const CLOSED: OfflinePeriod = {
  deviceId: STATION,
  startedAt: T("2026-12-16T06:00:00Z"),
  endedAt: T("2026-12-16T07:00:00Z"),
};

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation((work: (tx: unknown) => unknown) => work(db));
  db.$queryRaw.mockResolvedValue([{ name: "Station A" }]);
  db.device.findUnique.mockResolvedValue({ id: STATION });
  db.deviceOfflinePeriod.findMany.mockResolvedValue([]);
  db.deviceOfflinePeriod.findFirst.mockResolvedValue(null);
  db.user.findUnique.mockResolvedValue({ fullName: "Admin", email: "admin@example.com" });
  db.auditLog.create.mockResolvedValue({});
  db.alertThreshold.findMany.mockResolvedValue([]);
});

describe("filters", () => {
  test("only the admin role sees every reading", () => {
    expect(readingViewFor({ role: "admin" })).toBe("all");
    for (const role of NOT_ADMIN) expect(readingViewFor({ role })).toBe("public");
    expect(readingViewFor(undefined)).toBe("public");
    expect(readingViewFor(null)).toBe("public");
  });

  test("a reading is hidden from the start of a period up to (not at) its end", () => {
    const periods = [CLOSED, OPEN];
    expect(isHiddenAt(periods, STATION, T("2026-12-16T05:59:59Z"))).toBe(false);
    expect(isHiddenAt(periods, STATION, T("2026-12-16T06:00:00Z"))).toBe(true);
    expect(isHiddenAt(periods, STATION, T("2026-12-16T06:59:59Z"))).toBe(true);
    expect(isHiddenAt(periods, STATION, T("2026-12-16T07:00:00Z"))).toBe(false);
    expect(isHiddenAt(periods, STATION, T("2026-12-16T09:59:59Z"))).toBe(false);
    expect(isHiddenAt(periods, STATION, T("2026-12-16T10:00:00Z"))).toBe(true);
    expect(isHiddenAt(periods, STATION, T("2030-01-01T00:00:00Z"))).toBe(true);
    // another station's readings are untouched
    expect(isHiddenAt(periods, OTHER, T("2026-12-16T10:30:00Z"))).toBe(false);
  });

  test("the open period is the one without an end", () => {
    expect(openPeriodOf([CLOSED, OPEN], STATION)).toBe(OPEN);
    expect(openPeriodOf([CLOSED], STATION)).toBeNull();
    expect(openPeriodOf([CLOSED, OPEN], OTHER)).toBeNull();
  });

  test("Prisma filter: nothing without periods, else NOT each period", () => {
    expect(outsidePeriods([])).toEqual({});
    expect(outsidePeriods([CLOSED, OPEN])).toEqual({
      NOT: [
        { deviceId: STATION, observedAt: { gte: CLOSED.startedAt, lt: CLOSED.endedAt } },
        { deviceId: STATION, observedAt: { gte: OPEN.startedAt } },
      ],
    });
  });

  test("one station's readings stop where its open period starts", () => {
    expect(visibleReadingsOf([CLOSED, OPEN], STATION)).toEqual({
      AND: [
        { deviceId: STATION },
        outsidePeriods([CLOSED, OPEN]),
        { observedAt: { lt: OPEN.startedAt } },
      ],
    });
    // another station's periods don't apply
    expect(visibleReadingsOf([CLOSED, OPEN], OTHER)).toEqual({
      AND: [{ deviceId: OTHER }, {}],
    });
  });

  test("the cache tag changes with every switch", () => {
    const tags = new Set([
      periodsTag([]),
      periodsTag([OPEN]),
      periodsTag([{ ...OPEN, endedAt: T("2026-12-16T11:00:00Z") }]),
      periodsTag([CLOSED, OPEN]),
    ]);
    expect(tags.size).toBe(4);
    expect(periodsTag([])).toBe("public");
  });

  test("SQL condition uses the given alias", () => {
    const sql = notInOfflinePeriodSql("tp");
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain("op.device_id = tp.device_id");
    expect(sql).toContain("tp.observed_at >= op.started_at");
    expect(sql).toContain("op.ended_at IS NULL OR tp.observed_at < op.ended_at");
  });
});

describe("chart and average SQL", () => {
  const base = {
    deviceId: STATION,
    startDate: T("2026-12-16T00:00:00Z"),
    endDate: T("2026-12-16T12:00:00Z"),
    paramList: ["ph", "do"],
  };
  const mentions = (sql: string) => sql.split("device_offline_periods").length - 1;

  test("unchanged unless asked to hide", () => {
    expect(mentions(buildRegularAggregationQuery({ ...base, interval: "1h" }).query)).toBe(0);
    expect(mentions(buildMovingAverageQuery({ ...base, interval: "8h_ma" }).query)).toBe(0);
    expect(buildRegularAggregationQuery({ ...base, interval: "1h", hideOfflinePeriods: false }).query).toBe(
      buildRegularAggregationQuery({ ...base, interval: "1h" }).query,
    );
  });

  test("regular buckets: both the bucket list and the joined readings leave them out", () => {
    const { query, params } = buildRegularAggregationQuery({
      ...base,
      interval: "1h",
      hideOfflinePeriods: true,
    });
    expect(mentions(query)).toBe(2);
    expect(params).toHaveLength(4); // no new parameters
  });

  test("moving averages: the hourly readings leave them out", () => {
    const { query } = buildMovingAverageQuery({
      ...base,
      interval: "24h_ma",
      hideOfflinePeriods: true,
    });
    expect(mentions(query)).toBe(1);
  });
});

describe("the switch: admin only", () => {
  const paths = [
    ["get", `/api/devices/${STATION}/offline`],
    ["post", `/api/devices/${STATION}/offline`],
    ["post", `/api/devices/${STATION}/online`],
  ] as const;

  test.each(NOT_ADMIN)("%s is refused on every route", async (role) => {
    for (const [method, path] of paths) {
      await request(app)[method](path).set("Authorization", tokenFor(role)).expect(403);
    }
    expect(db.deviceOfflinePeriod.create).not.toHaveBeenCalled();
    expect(db.deviceOfflinePeriod.update).not.toHaveBeenCalled();
  });

  test("no token: 401", async () => {
    for (const [method, path] of paths) await request(app)[method](path).expect(401);
  });

  test("a station ID that isn't a UUID: 404", async () => {
    await request(app).get("/api/devices/nope/offline").set("Authorization", ADMIN).expect(404);
    await request(app).post("/api/devices/nope/offline").set("Authorization", ADMIN).expect(404);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test("a station that doesn't exist: 404", async () => {
    db.$queryRaw.mockResolvedValue([]);
    await request(app).post(`/api/devices/${STATION}/offline`).set("Authorization", ADMIN).expect(404);
    expect(db.deviceOfflinePeriod.create).not.toHaveBeenCalled();
  });
});

describe("the switch", () => {
  test("state: not offline", async () => {
    const res = await request(app)
      .get(`/api/devices/${STATION}/offline`)
      .set("Authorization", ADMIN)
      .expect(200);
    expect(res.body.data).toMatchObject({ deviceId: STATION, offline: false, since: null, periods: [] });
  });

  test("show as offline opens a period now, locked, and audited", async () => {
    const started = new Date();
    const period = { id: "p1", deviceId: STATION, startedAt: started, endedAt: null, startedBy: ADMIN_ID };
    db.deviceOfflinePeriod.create.mockResolvedValue(period);
    db.deviceOfflinePeriod.findMany.mockResolvedValue([period]);

    const res = await request(app)
      .post(`/api/devices/${STATION}/offline`)
      .set("Authorization", ADMIN)
      .expect(201);

    expect(db.$queryRaw).toHaveBeenCalled(); // SELECT ... FOR UPDATE
    expect(String(db.$queryRaw.mock.calls[0][0].join("?"))).toContain("FOR UPDATE");
    expect(db.deviceOfflinePeriod.create).toHaveBeenCalledWith({
      data: { deviceId: STATION, startedBy: ADMIN_ID },
    });
    expect(res.body.data).toMatchObject({
      offline: true,
      since: started.toISOString(),
      startedBy: { name: "Admin", email: "admin@example.com" },
    });
    const audit = db.auditLog.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({
      action: "DEVICE_SHOWN_OFFLINE",
      actionCategory: "DEVICE_MANAGEMENT",
      entityType: "DEVICE",
      entityId: STATION,
      newValue: { shownOffline: true },
    });
  });

  test("show as offline twice: 409, no second period", async () => {
    db.deviceOfflinePeriod.findFirst.mockResolvedValue({ id: "p1" });
    const res = await request(app)
      .post(`/api/devices/${STATION}/offline`)
      .set("Authorization", ADMIN)
      .expect(409);
    expect(res.body.error).toMatch(/already shown as offline/);
    expect(db.deviceOfflinePeriod.create).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  test("bring back online closes the open period now, and is audited", async () => {
    db.deviceOfflinePeriod.findFirst.mockResolvedValue({ id: "p1" });
    db.deviceOfflinePeriod.update.mockImplementation(({ data }) =>
      Promise.resolve({ id: "p1", deviceId: STATION, startedAt: OPEN.startedAt, ...data }),
    );
    await request(app).post(`/api/devices/${STATION}/online`).set("Authorization", ADMIN).expect(200);

    const { where, data } = db.deviceOfflinePeriod.update.mock.calls[0][0];
    expect(where).toEqual({ id: "p1" });
    expect(data.endedBy).toBe(ADMIN_ID);
    expect(Date.now() - data.endedAt.getTime()).toBeLessThan(5000);
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: "DEVICE_BACK_ONLINE",
      newValue: { shownOffline: false },
    });
  });

  test("bring back online when it isn't offline: 409", async () => {
    await request(app).post(`/api/devices/${STATION}/online`).set("Authorization", ADMIN).expect(409);
    expect(db.deviceOfflinePeriod.update).not.toHaveBeenCalled();
  });
});

describe("device status", () => {
  const minuteAgo = () => new Date(Date.now() - 60_000);

  test("everyone but admin: offline at once while shown as offline", async () => {
    const periodStart = new Date(Date.now() - 30_000);
    db.deviceOfflinePeriod.findMany.mockResolvedValue([{ deviceId: STATION, startedAt: periodStart, endedAt: null }]);
    db.telemetryProcessed.findFirst.mockResolvedValue({ observedAt: minuteAgo() });

    for (const role of NOT_ADMIN) {
      const res = await request(app)
        .get(`/api/sensors/device-status?deviceId=${STATION}`)
        .set("Authorization", tokenFor(role))
        .expect(200);
      expect(res.body.data.isActive).toBe(false);
    }
    // and the latest reading is looked for before the switch
    const where = db.telemetryProcessed.findFirst.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ observedAt: { lt: periodStart } });
  });

  test("admin: the real status", async () => {
    db.telemetryProcessed.findFirst.mockResolvedValue({ observedAt: minuteAgo() });
    const res = await request(app)
      .get(`/api/sensors/device-status?deviceId=${STATION}`)
      .set("Authorization", ADMIN)
      .expect(200);
    expect(res.body.data.isActive).toBe(true);
    expect(db.deviceOfflinePeriod.findMany).not.toHaveBeenCalled();
  });
});

describe("live values", () => {
  const live = (readings: Record<string, { value: number; at: string }>) =>
    JSON.stringify({ timestamp: "2026-12-16T10:30:00Z", deviceId: STATION, readings });

  test("everyone but admin: nothing while shown as offline", async () => {
    cache.get.mockResolvedValue(live({ ph: { value: 7.1, at: "2026-12-16T10:30:00Z" } }));
    db.deviceOfflinePeriod.findMany.mockResolvedValue([OPEN]);
    await request(app)
      .get(`/api/live/realtime-params?deviceId=${STATION}`)
      .set("Authorization", tokenFor("user"))
      .expect(404);
  });

  test("admin: everything", async () => {
    cache.get.mockResolvedValue(live({ ph: { value: 7.1, at: "2026-12-16T10:30:00Z" } }));
    const res = await request(app)
      .get(`/api/live/realtime-params?deviceId=${STATION}`)
      .set("Authorization", ADMIN)
      .expect(200);
    expect(res.body.data.readings.ph.value).toBe(7.1);
  });

  test("after a period: values observed inside it are dropped", async () => {
    cache.get.mockResolvedValue(
      live({
        ph: { value: 7.1, at: "2026-12-16T07:05:00Z" }, // after the period
        do: { value: 6.2, at: "2026-12-16T06:30:00Z" }, // inside it
        temperature: { value: 29, at: "2026-12-16T14:31:00" }, // sensor-local (UTC+8) = 06:31Z, inside
        turbidity: { value: 12, at: "not a time" }, // unreadable
      }),
    );
    db.deviceOfflinePeriod.findMany.mockResolvedValue([CLOSED]);
    const res = await request(app)
      .get(`/api/live/realtime-params?deviceId=${STATION}`)
      .set("Authorization", tokenFor("mbip_admin"))
      .expect(200);
    expect(Object.keys(res.body.data.readings)).toEqual(["ph"]);
  });

  test("a station ID that isn't a UUID has no live data", async () => {
    await request(app)
      .get("/api/live/realtime-params?deviceId=nope")
      .set("Authorization", ADMIN)
      .expect(404);
    expect(cache.get).not.toHaveBeenCalled();
  });
});

describe("alerts", () => {
  test("paused while the station is shown as offline", async () => {
    db.deviceOfflinePeriod.findFirst.mockResolvedValue({ startedAt: OPEN.startedAt });
    const results = await batchEvaluateParameters(STATION, T("2026-12-16T10:30:00Z"), { ph: 9 });
    expect(results).toEqual([]);
    expect(db.alertThreshold.findMany).not.toHaveBeenCalled();
    const { where } = db.deviceOfflinePeriod.findFirst.mock.calls[0][0];
    expect(where).toEqual({
      deviceId: STATION,
      startedAt: { lte: T("2026-12-16T10:30:00Z") },
      OR: [{ endedAt: null }, { endedAt: { gt: T("2026-12-16T10:30:00Z") } }],
    });
  });

  test("evaluated as usual otherwise", async () => {
    await batchEvaluateParameters(STATION, T("2026-12-16T10:30:00Z"), { ph: 9 });
    expect(db.alertThreshold.findMany).toHaveBeenCalled();
  });
});
