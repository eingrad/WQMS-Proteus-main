/**
 * Third-party data API routes (/api/external/v1) with the database mocked:
 * keys, station access, query errors, paging, error responses, rate limits.
 * The queries themselves were checked by hand against PostgreSQL holding a
 * year of demo readings (prisma/seed-demo.ts).
 */
jest.mock("../src/config/database", () => ({
  __esModule: true,
  default: {
    apiClient: { findUnique: jest.fn(), update: jest.fn() },
    device: { findMany: jest.fn(), findUnique: jest.fn() },
    telemetryProcessed: { findFirst: jest.fn(), findMany: jest.fn() },
    maintenanceLog: { findMany: jest.fn() },
    deviceOfflinePeriod: { findMany: jest.fn() },
  },
}));
jest.mock("../src/config/logger", () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), http: jest.fn(), log: jest.fn() },
}));
jest.mock("../src/services/telemetry/operations/aggregation", () => ({
  getTimeSeriesData: jest.fn(),
}));

import express from "express";
import request from "supertest";
import { Prisma } from "@prisma/client";
import prisma from "../src/config/database";
import logger from "../src/config/logger";
import { getTimeSeriesData } from "../src/services/telemetry/operations/aggregation";
import externalRoutes from "../src/routes/external.routes";
import { READING_SELECT } from "../src/services/external-api/data.service";
import { PUBLIC_PARAMETERS, READING_FIELDS } from "../src/services/external-api/parameters";
import { decodeCursor, encodeCursor } from "../src/services/external-api/query";
import { generateApiKey, hashApiKey } from "../src/utils/api-key";

const db = prisma as unknown as {
  apiClient: { findUnique: jest.Mock; update: jest.Mock };
  device: { findMany: jest.Mock; findUnique: jest.Mock };
  telemetryProcessed: { findFirst: jest.Mock; findMany: jest.Mock };
  maintenanceLog: { findMany: jest.Mock };
  deviceOfflinePeriod: { findMany: jest.Mock };
};
const timeSeries = getTimeSeriesData as jest.Mock;

const app = express();
app.use("/api/external/v1", externalRoutes);
const BASE = "/api/external/v1";

const STATION_A = {
  id: "11111111-1111-4111-8111-111111111111",
  deviceCode: "WQMS-A",
  name: "Station A",
  location: "River A",
  latitude: new Prisma.Decimal("1.46"),
  longitude: new Prisma.Decimal("103.64"),
  status: "active",
};
const STATION_B = {
  ...STATION_A,
  id: "22222222-2222-4222-8222-222222222222",
  deviceCode: "WQMS-B",
  name: "Station B",
};
const STATIONS = [STATION_A, STATION_B];

/** Stored API clients by key hash, as the mocked api_clients table. */
const clients = new Map<string, Record<string, unknown>>();
let clientCount = 0;

/** A new key, for station A unless overridden. Each test's own key keeps its rate-limit count apart. */
const issueKey = (overrides: Record<string, unknown> = {}): string => {
  const key = generateApiKey();
  clients.set(hashApiKey(key), {
    id: `client-${++clientCount}`,
    name: "Acme Data",
    keyPrefix: key.slice(0, 12),
    keyHash: hashApiKey(key),
    allStations: false,
    deviceIds: [STATION_A.id],
    expiresAt: null,
    revokedAt: null,
    lastUsedAt: null,
    createdAt: new Date(),
    ...overrides,
  });
  return key;
};

const get = (path: string, key?: string) => {
  const req = request(app).get(`${BASE}${path}`);
  return key ? req.set("X-API-Key", key) : req;
};

/** A stored reading as READING_SELECT returns it. */
const storedReading = (iso: string, recordId: string, extra: Record<string, unknown> = {}) => ({
  recordId,
  observedAt: new Date(iso),
  phValue: new Prisma.Decimal("7.41"),
  doValue: new Prisma.Decimal("6.82"),
  nh3nValue: new Prisma.Decimal("0.12"),
  codValue: new Prisma.Decimal("14.2"),
  bodValue: new Prisma.Decimal("1.9"),
  tssValue: new Prisma.Decimal("28.4"),
  tempValue: new Prisma.Decimal("29.6"),
  validationStatuses: [],
  ...extra,
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

beforeEach(() => {
  jest.clearAllMocks();
  db.apiClient.findUnique.mockImplementation(({ where }) =>
    Promise.resolve(clients.get(where.keyHash) ?? null),
  );
  db.apiClient.update.mockResolvedValue({});
  db.device.findUnique.mockImplementation(({ where }) =>
    Promise.resolve(STATIONS.find((d) => d.deviceCode === where.deviceCode) ?? null),
  );
  db.device.findMany.mockImplementation(({ where }) =>
    Promise.resolve(STATIONS.filter((d) => !where.id || where.id.in.includes(d.id))),
  );
  db.telemetryProcessed.findFirst.mockResolvedValue(null);
  db.telemetryProcessed.findMany.mockResolvedValue([]);
  db.maintenanceLog.findMany.mockResolvedValue([]);
  db.deviceOfflinePeriod.findMany.mockResolvedValue([]);
  timeSeries.mockResolvedValue([]);
});

describe("API key", () => {
  test("is required", async () => {
    const res = await get("/stations").expect(401);
    expect(res.body).toEqual({
      success: false,
      error: "API key required: send it in the X-API-Key header",
    });
    expect(db.apiClient.findUnique).not.toHaveBeenCalled();
  });

  test("a malformed key is refused without a database lookup", async () => {
    const res = await get("/stations", "not-a-key").expect(401);
    expect(res.body.error).toBe("Invalid API key");
    expect(db.apiClient.findUnique).not.toHaveBeenCalled();
  });

  test("an unknown key is refused", async () => {
    const res = await get("/stations", generateApiKey()).expect(401);
    expect(res.body.error).toBe("Invalid API key");
  });

  test("a revoked key is refused", async () => {
    const key = issueKey({ revokedAt: new Date() });
    expect((await get("/stations", key).expect(401)).body.error).toBe(
      "This API key has been revoked",
    );
  });

  test("an expired key is refused; one not yet expired works", async () => {
    const expired = issueKey({ expiresAt: new Date(Date.now() - 1000) });
    expect((await get("/stations", expired).expect(401)).body.error).toBe(
      "This API key has expired",
    );
    await get("/stations", issueKey({ expiresAt: new Date(Date.now() + 60_000) })).expect(200);
  });

  test("is accepted as X-API-Key or as Authorization: Bearer", async () => {
    const key = issueKey();
    await get("/stations", key).expect(200);
    await request(app).get(`${BASE}/stations`).set("Authorization", `Bearer ${key}`).expect(200);
    await request(app).get(`${BASE}/stations`).set("Authorization", `bearer ${key}`).expect(200);
  });

  test("is not accepted in the URL, which would put it in the logs", async () => {
    const key = issueKey();
    await request(app).get(`${BASE}/stations?api_key=${key}`).expect(401);
  });

  test("records when it was last used, at most once a minute", async () => {
    const key = issueKey();
    await get("/stations", key).expect(200);
    await get("/stations", key).expect(200);
    expect(db.apiClient.update).toHaveBeenCalledTimes(1);
    expect(db.apiClient.update.mock.calls[0][0].data.lastUsedAt).toBeInstanceOf(Date);
  });
});

test("responses are marked not to be cached", async () => {
  expect((await get("/parameters", issueKey()).expect(200)).headers["cache-control"]).toBe(
    "no-store",
  );
  expect((await get("/parameters").expect(401)).headers["cache-control"]).toBe("no-store");
});

test("GET /parameters lists the published parameters and the WQI", async () => {
  const res = await get("/parameters", issueKey()).expect(200);
  expect(res.body.data.map((p: { code: string }) => p.code)).toEqual([
    ...PUBLIC_PARAMETERS,
    "wqi",
  ]);
});

describe("stations", () => {
  test("a key lists only the stations it may read", async () => {
    db.telemetryProcessed.findFirst.mockResolvedValue({
      observedAt: new Date("2026-12-13T02:15:00Z"),
    });
    const res = await get("/stations", issueKey()).expect(200);
    expect(db.device.findMany.mock.calls[0][0].where).toEqual({
      id: { in: [STATION_A.id] },
    });
    expect(res.body).toEqual({
      success: true,
      data: [
        {
          code: "WQMS-A",
          name: "Station A",
          location: "River A",
          latitude: 1.46,
          longitude: 103.64,
          status: "active",
          lastReadingAt: "2026-12-13T02:15:00.000Z",
        },
      ],
    });
  });

  test("an all-stations key lists every station", async () => {
    const res = await get("/stations", issueKey({ allStations: true, deviceIds: [] })).expect(200);
    expect(db.device.findMany.mock.calls[0][0].where).toEqual({});
    expect(res.body.data.map((s: { code: string }) => s.code)).toEqual(["WQMS-A", "WQMS-B"]);
  });

  test("one station", async () => {
    const res = await get("/stations/WQMS-A", issueKey()).expect(200);
    expect(res.body.data).toMatchObject({ code: "WQMS-A", lastReadingAt: null });
  });

  test("a station the key may not read: 403", async () => {
    const res = await get("/stations/WQMS-B", issueKey()).expect(403);
    expect(res.body).toEqual({
      success: false,
      error: 'This API key has no access to station "WQMS-B"',
    });
  });

  test("no such station: 404", async () => {
    const res = await get("/stations/NOPE/readings/latest", issueKey()).expect(404);
    expect(res.body.error).toBe('Station "NOPE" not found');
  });
});

describe("readings", () => {
  const range = "from=2026-12-13T00:00:00%2B08:00&to=2026-12-14T00:00:00%2B08:00";

  test("from and to are required", async () => {
    const res = await get("/stations/WQMS-A/readings", issueKey()).expect(400);
    expect(res.body).toEqual({
      success: false,
      error: "from: is required; to: is required",
      details: [
        { field: "from", message: "is required" },
        { field: "to", message: "is required" },
      ],
    });
    expect(db.telemetryProcessed.findMany).not.toHaveBeenCalled();
  });

  test("a page of readings, oldest first, with the cursor for the next page", async () => {
    db.telemetryProcessed.findMany.mockResolvedValue([
      storedReading("2026-12-12T16:00:00Z", uuid(1)),
      storedReading("2026-12-12T16:01:00Z", uuid(2)),
      storedReading("2026-12-12T16:02:00Z", uuid(3)), // the extra one: more pages
    ]);
    const res = await get(`/stations/WQMS-A/readings?${range}&limit=2`, issueKey()).expect(200);

    const args = db.telemetryProcessed.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      deviceId: STATION_A.id,
      observedAt: {
        gte: new Date("2026-12-12T16:00:00Z"),
        lt: new Date("2026-12-13T16:00:00Z"),
      },
    });
    expect(args.orderBy).toEqual([{ observedAt: "asc" }, { recordId: "asc" }]);
    expect(args.take).toBe(3);

    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0]).toEqual({
      id: uuid(1),
      observedAt: "2026-12-12T16:00:00.000Z",
      values: { ph: 7.41, do: 6.82, nh3n: 0.12, cod: 14.2, bod: 1.9, tss: 28.4, temperature: 29.6 },
      flags: {},
    });
    expect(res.body.meta).toEqual({
      station: "WQMS-A",
      from: "2026-12-12T16:00:00.000Z",
      to: "2026-12-13T16:00:00.000Z",
      parameters: [...PUBLIC_PARAMETERS],
    });
    expect(decodeCursor(res.body.pagination.nextCursor)).toEqual({
      observedAt: new Date("2026-12-12T16:01:00Z"),
      recordId: uuid(2),
    });
    expect(res.body.pagination.limit).toBe(2);
  });

  test("the next page starts after the cursor; the last page has no cursor", async () => {
    const cursor = encodeCursor({ observedAt: new Date("2026-12-12T16:01:00Z"), recordId: uuid(2) });
    db.telemetryProcessed.findMany.mockResolvedValue([storedReading("2026-12-12T16:02:00Z", uuid(3))]);
    const res = await get(
      `/stations/WQMS-A/readings?${range}&limit=2&cursor=${cursor}`,
      issueKey(),
    ).expect(200);

    expect(db.telemetryProcessed.findMany.mock.calls[0][0].where).toEqual({
      deviceId: STATION_A.id,
      observedAt: {
        gte: new Date("2026-12-12T16:01:00Z"),
        lt: new Date("2026-12-13T16:00:00Z"),
      },
      OR: [
        { observedAt: { gt: new Date("2026-12-12T16:01:00Z") } },
        { recordId: { gt: uuid(2) } },
      ],
    });
    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination.nextCursor).toBeNull();
  });

  test("flags from maintenance windows and validation, for the parameters asked for", async () => {
    db.telemetryProcessed.findMany.mockResolvedValue([
      storedReading("2026-12-12T16:00:00Z", uuid(1)),
      storedReading("2026-12-12T16:01:00Z", uuid(2), {
        validationStatuses: [{ parameter: "do", status: "out_of_range" }],
      }),
    ]);
    db.maintenanceLog.findMany.mockResolvedValue([
      { startTime: new Date("2026-12-12T15:00:00Z"), endTime: new Date("2026-12-12T16:00:00Z") },
    ]);
    const res = await get(`/stations/WQMS-A/readings?${range}&parameters=ph,do`, issueKey()).expect(
      200,
    );

    expect(db.maintenanceLog.findMany.mock.calls[0][0].where).toEqual({
      deviceId: STATION_A.id,
      deletedAt: null,
      startTime: { lte: new Date("2026-12-12T16:01:00Z") },
      endTime: { gte: new Date("2026-12-12T16:00:00Z") },
    });
    expect(res.body.data.map((r: { flags: object }) => r.flags)).toEqual([
      { ph: "maintenance", do: "maintenance" },
      { do: "out_of_range" },
    ]);
    expect(Object.keys(res.body.data[0].values)).toEqual(["ph", "do"]);
  });

  test("an empty range is an empty page", async () => {
    const res = await get(`/stations/WQMS-A/readings?${range}`, issueKey()).expect(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.pagination.nextCursor).toBeNull();
    expect(db.maintenanceLog.findMany).not.toHaveBeenCalled();
  });

  test("reads every published value the formatter needs", () => {
    for (const field of Object.values(READING_FIELDS)) {
      expect(READING_SELECT[field]).toBe(true);
    }
  });
});

describe("latest reading", () => {
  test("null when the station has no readings yet", async () => {
    const res = await get("/stations/WQMS-A/readings/latest", issueKey()).expect(200);
    expect(res.body).toEqual({
      success: true,
      data: null,
      meta: { station: "WQMS-A", parameters: [...PUBLIC_PARAMETERS] },
    });
  });

  test("the newest reading", async () => {
    db.telemetryProcessed.findFirst.mockResolvedValue(storedReading("2026-12-13T02:15:00Z", uuid(9)));
    const res = await get("/stations/WQMS-A/readings/latest?parameters=temperature", issueKey()).expect(
      200,
    );
    expect(db.telemetryProcessed.findFirst.mock.calls[0][0].orderBy).toEqual([
      { observedAt: "desc" },
      { recordId: "desc" },
    ]);
    expect(res.body.data).toEqual({
      id: uuid(9),
      observedAt: "2026-12-13T02:15:00.000Z",
      values: { temperature: 29.6 },
      flags: {},
    });
  });
});

describe("averages", () => {
  const range = "from=2026-12-13T00:00:00Z&to=2026-12-13T03:00:00Z";
  const row = (bucket: string) => {
    const r: Record<string, unknown> = { bucket, wqi_avg: 85.1, wqi_class: "II", wqi_status: "Clean" };
    for (const p of PUBLIC_PARAMETERS) {
      Object.assign(r, { [`${p}_avg`]: 7, [`${p}_min`]: 6, [`${p}_max`]: 8, [`${p}_count`]: 60, [`${p}_maintenance_count`]: 0 });
    }
    return r;
  };

  test("asks for all seven parameters and gives the periods oldest first", async () => {
    // getTimeSeriesData returns the newest first
    timeSeries.mockResolvedValue([row("2026-12-13T01:00:00.000Z"), row("2026-12-13T00:00:00.000Z")]);
    const res = await get(`/stations/WQMS-A/averages?${range}&parameters=ph,wqi`, issueKey()).expect(200);

    expect(timeSeries).toHaveBeenCalledWith({
      deviceId: STATION_A.id,
      startDate: new Date("2026-12-13T00:00:00Z"),
      endDate: new Date("2026-12-13T03:00:00Z"),
      interval: "1h",
      parameters: "ph,do,nh3n,cod,bod,tss,temperature",
    });
    expect(res.body.data.map((p: { periodStart: string }) => p.periodStart)).toEqual([
      "2026-12-13T00:00:00.000Z",
      "2026-12-13T01:00:00.000Z",
    ]);
    expect(res.body.data[0]).toEqual({
      periodStart: "2026-12-13T00:00:00.000Z",
      periodEnd: "2026-12-13T01:00:00.000Z",
      values: { ph: { avg: 7, min: 6, max: 8, readings: 60, capturePct: 100, status: "valid" } },
      wqi: { value: 85.1, class: "II", status: "Clean" },
    });
    expect(res.body.meta).toEqual({
      station: "WQMS-A",
      interval: "1h",
      from: "2026-12-13T00:00:00.000Z",
      to: "2026-12-13T03:00:00.000Z",
      parameters: ["ph", "wqi"],
    });
  });

  test("a span too long for the interval is refused before any query", async () => {
    const res = await get(
      "/stations/WQMS-A/averages?interval=1h&from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z",
      issueKey(),
    ).expect(400);
    expect(res.body.error).toBe("to: must be at most 31 days after from for interval 1h");
    expect(timeSeries).not.toHaveBeenCalled();
  });

  test("daily averages carry the Malaysian date", async () => {
    timeSeries.mockResolvedValue([row("2026-12-12T16:00:00.000Z")]);
    const res = await get(
      "/stations/WQMS-A/averages?interval=24h&from=2026-12-13T00:00:00%2B08:00&to=2026-12-14T00:00:00%2B08:00",
      issueKey(),
    ).expect(200);
    expect(timeSeries.mock.calls[0][0].interval).toBe("24h");
    expect(res.body.data[0]).toMatchObject({
      periodStart: "2026-12-12T16:00:00.000Z",
      periodEnd: "2026-12-13T16:00:00.000Z",
      date: "2026-12-13",
    });
  });
});

describe("everything else", () => {
  test("an unknown endpoint is a JSON 404, not a request for a staff login", async () => {
    const res = await get("/nope?x=1", issueKey()).expect(404);
    expect(res.body).toEqual({ success: false, error: "Not found: GET /api/external/v1/nope" });
  });

  test("nothing can be written", async () => {
    const res = await request(app)
      .post(`${BASE}/stations`)
      .set("X-API-Key", issueKey())
      .send({ code: "X" })
      .expect(404);
    expect(res.body.success).toBe(false);
  });

  test("an unexpected error is logged but not shown to the caller", async () => {
    db.device.findMany.mockRejectedValue(
      new Error('Invalid `prisma.device.findMany()` invocation: relation "devices" does not exist'),
    );
    const res = await get("/stations", issueKey()).expect(500);
    expect(res.body).toEqual({ success: false, error: "Internal server error" });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  test("each key has its own rate limit", async () => {
    process.env.EXTERNAL_API_RATE_LIMIT_PER_MINUTE = "3";
    try {
      const key = issueKey();
      for (let i = 0; i < 3; i++) await get("/parameters", key).expect(200);
      const limited = await get("/parameters", key).expect(429);
      expect(limited.body).toEqual({
        success: false,
        error: "Too many requests for this API key. Please wait a minute and try again.",
      });
      expect(limited.headers["ratelimit-policy"]).toMatch(/^"api-key"; q=3; w=60\b/);
      expect(limited.headers["ratelimit"]).toMatch(/^"api-key"; r=0; t=\d+$/);
      await get("/parameters", issueKey()).expect(200); // another key is unaffected
    } finally {
      delete process.env.EXTERNAL_API_RATE_LIMIT_PER_MINUTE;
    }
  });

  test("a key may have two requests in progress at once", async () => {
    let finish = () => {};
    const slowQuery = new Promise<unknown[]>((resolve) => (finish = () => resolve([])));
    timeSeries.mockReturnValue(slowQuery);
    const key = issueKey();
    const averages = `/stations/WQMS-A/averages?from=2026-12-13T00:00:00Z&to=2026-12-13T03:00:00Z`;

    const first = get(averages, key).then((res) => res);
    const second = get(averages, key).then((res) => res);
    try {
      while (timeSeries.mock.calls.length < 2) await new Promise((r) => setTimeout(r, 5));

      const third = await get("/parameters", key).expect(429);
      expect(third.body).toEqual({
        success: false,
        error: "This API key already has 2 requests in progress. Wait for one to finish, then try again.",
      });
      expect(third.headers["retry-after"]).toBe("1");
      await get("/parameters", issueKey()).expect(200); // another key is unaffected
    } finally {
      finish(); // also when an expectation fails, so the two requests end
    }
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    await get("/parameters", key).expect(200); // both done: room again
  });
});
