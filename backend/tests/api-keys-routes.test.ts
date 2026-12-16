/**
 * The dashboard's API key management (/api/api-keys) with the database mocked:
 * who may use it (admin only, not mbip_admin), listing, creating, revoking,
 * input errors and the audit log. Also the date helpers both it and the
 * command-line tool (prisma/api-keys.ts) use.
 */
jest.mock("../src/config/database", () => ({
  __esModule: true,
  default: {
    apiClient: {
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
    },
    device: { findMany: jest.fn() },
    user: { findUnique: jest.fn() },
    auditLog: { create: jest.fn() },
  },
}));
jest.mock("../src/config/logger", () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), http: jest.fn(), log: jest.fn() },
}));

// utils/jwt.ts refuses to load without these, so set them before requiring it.
process.env.JWT_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";

import express from "express";
import request from "supertest";
import prisma from "../src/config/database";
import logger from "../src/config/logger";
import {
  apiKeyStatus,
  endOfMalaysianDay,
  lastMalaysianDay,
} from "../src/services/api-keys.service";
import { apiKeyPrefix, hashApiKey, isWellFormedApiKey } from "../src/utils/api-key";

/* eslint-disable @typescript-eslint/no-require-imports */
const { generateAccessToken } = require("../src/utils/jwt") as typeof import("../src/utils/jwt");
const apiKeysRoutes = (require("../src/routes/api-keys.routes") as typeof import("../src/routes/api-keys.routes")).default;
/* eslint-enable @typescript-eslint/no-require-imports */

const db = prisma as unknown as {
  apiClient: { findMany: jest.Mock; create: jest.Mock; updateMany: jest.Mock; findUnique: jest.Mock };
  device: { findMany: jest.Mock };
  user: { findUnique: jest.Mock };
  auditLog: { create: jest.Mock };
};

const app = express();
app.use(express.json());
app.use("/api/api-keys", apiKeysRoutes);
const BASE = "/api/api-keys";

const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const tokenFor = (role: string) =>
  `Bearer ${generateAccessToken({ userId: ADMIN_ID, email: `${role}@example.com`, role })}`;
const ADMIN = tokenFor("admin");

const STATION_A = { id: "11111111-1111-4111-8111-111111111111", deviceCode: "WQMS-A", name: "Station A" };
const STATION_B = { id: "22222222-2222-4222-8222-222222222222", deviceCode: "WQMS-B", name: "Station B" };
const KEY_ID = "33333333-3333-4333-8333-333333333333";

/** The account loaded with each key. */
const WITH_ACCOUNT = { user: { select: { id: true, fullName: true, email: true, isActive: true } } };

/** A stored api_clients row. */
const storedKey = (overrides: Record<string, unknown> = {}) => ({
  id: KEY_ID,
  name: "Acme Data",
  keyPrefix: "wqms_Xb3k9Qp",
  keyHash: "f".repeat(64),
  allStations: false,
  deviceIds: [STATION_A.id],
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  createdAt: new Date("2026-12-01T02:00:00.000Z"),
  userId: null,
  keyEncrypted: null,
  ...overrides,
});

/** The device rows whose IDs a findMany asks for. */
const devicesFor = (args: { where?: { id?: { in?: string[] } } }) =>
  [STATION_A, STATION_B].filter((d) => args.where?.id?.in?.includes(d.id) ?? true);

beforeEach(() => {
  jest.clearAllMocks();
  db.device.findMany.mockImplementation(async (args) => devicesFor(args));
  db.user.findUnique.mockResolvedValue({ email: "admin@example.com", userRole: { roleId: "admin" } });
  db.auditLog.create.mockResolvedValue({});
  db.apiClient.create.mockImplementation(async ({ data }) => ({
    ...storedKey(),
    ...data,
    id: KEY_ID,
    createdAt: new Date(),
  }));
});

describe("date helpers", () => {
  it("ends a last day at midnight Malaysian time, 16:00 UTC", () => {
    expect(endOfMalaysianDay("2027-12-31")?.toISOString()).toBe("2027-12-31T16:00:00.000Z");
    expect(endOfMalaysianDay(" 2028-02-29 ")?.toISOString()).toBe("2028-02-29T16:00:00.000Z");
  });

  it("refuses dates that don't exist or aren't written YYYY-MM-DD", () => {
    for (const bad of ["2027-02-29", "2027-13-01", "2027-1-5", "31/12/2027", "2027-12-31T00:00", ""]) {
      expect(endOfMalaysianDay(bad)).toBeNull();
    }
  });

  it("gives back the last day from the expiry", () => {
    expect(lastMalaysianDay(new Date("2027-12-31T16:00:00.000Z"))).toBe("2027-12-31");
    expect(lastMalaysianDay(endOfMalaysianDay("2026-01-01")!)).toBe("2026-01-01");
  });

  it("works out a key's status as the API does", () => {
    const now = new Date("2026-12-14T00:00:00.000Z");
    expect(apiKeyStatus({ revokedAt: null, expiresAt: null }, now)).toBe("active");
    expect(apiKeyStatus({ revokedAt: null, expiresAt: new Date("2026-12-14T00:00:01Z") }, now)).toBe("active");
    expect(apiKeyStatus({ revokedAt: null, expiresAt: now }, now)).toBe("expired");
    expect(apiKeyStatus({ revokedAt: now, expiresAt: new Date("2020-01-01") }, now)).toBe("revoked");
  });
});

describe("who may manage keys", () => {
  const calls = [
    () => request(app).get(BASE),
    () => request(app).post(BASE).send({ name: "X", allStations: true }),
    () => request(app).post(`${BASE}/${KEY_ID}/revoke`),
  ];

  it("asks for a login", async () => {
    for (const call of calls) {
      const res = await call();
      expect(res.status).toBe(401);
    }
  });

  it.each(["mbip_admin", "qa_qc", "technician", "user"])("refuses %s", async (role) => {
    for (const call of calls) {
      const res = await call().set("Authorization", tokenFor(role));
      expect(res.status).toBe(403);
    }
    expect(db.apiClient.findMany).not.toHaveBeenCalled();
    expect(db.apiClient.create).not.toHaveBeenCalled();
    expect(db.apiClient.updateMany).not.toHaveBeenCalled();
  });
});

describe("GET /api/api-keys", () => {
  it("lists keys with status, stations and last day, newest first, never cached", async () => {
    db.apiClient.findMany.mockResolvedValue([
      storedKey({ id: "k1", deviceIds: [STATION_A.id, "44444444-4444-4444-8444-444444444444"] }),
      storedKey({ id: "k2", allStations: true, deviceIds: [], expiresAt: new Date("2027-12-31T16:00:00.000Z") }),
      storedKey({ id: "k3", expiresAt: new Date("2026-01-01T16:00:00.000Z") }),
      storedKey({ id: "k4", revokedAt: new Date("2026-12-10T01:00:00.000Z"), lastUsedAt: new Date("2026-12-09T05:00:00.000Z") }),
    ]);

    const res = await request(app).get(BASE).set("Authorization", ADMIN);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(db.apiClient.findMany).toHaveBeenCalledWith({ orderBy: { createdAt: "desc" }, include: WITH_ACCOUNT });
    const [k1, k2, k3, k4] = res.body.data;
    expect(k1).toMatchObject({
      status: "active",
      allStations: false,
      stations: [
        { id: STATION_A.id, code: "WQMS-A", name: "Station A" },
        { id: "44444444-4444-4444-8444-444444444444", code: null, name: null },
      ],
      lastDay: null,
    });
    expect(k1).not.toHaveProperty("keyHash");
    expect(k2).toMatchObject({ status: "active", allStations: true, stations: [], lastDay: "2027-12-31" });
    expect(k3).toMatchObject({ status: "expired", lastDay: "2026-01-01" });
    expect(k4).toMatchObject({
      status: "revoked",
      revokedAt: "2026-12-10T01:00:00.000Z",
      lastUsedAt: "2026-12-09T05:00:00.000Z",
    });
  });
});

describe("POST /api/api-keys", () => {
  it("creates a key for all stations and shows it once", async () => {
    const res = await request(app)
      .post(BASE)
      .set("Authorization", ADMIN)
      .send({ name: "  Acme Data ", allStations: true, lastDay: "2027-12-31" });

    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const { key, apiKey } = res.body.data;
    expect(isWellFormedApiKey(key)).toBe(true);
    expect(db.apiClient.create).toHaveBeenCalledWith({
      data: {
        name: "Acme Data",
        keyPrefix: apiKeyPrefix(key),
        keyHash: hashApiKey(key),
        allStations: true,
        deviceIds: [],
        expiresAt: new Date("2027-12-31T16:00:00.000Z"),
      },
      include: WITH_ACCOUNT,
    });
    expect(apiKey).toMatchObject({
      id: KEY_ID,
      name: "Acme Data",
      keyPrefix: apiKeyPrefix(key),
      status: "active",
      allStations: true,
      lastDay: "2027-12-31",
    });
  });

  it("creates a key for chosen stations, with no end date", async () => {
    const res = await request(app)
      .post(BASE)
      .set("Authorization", ADMIN)
      .send({ name: "Acme Data", allStations: false, stationIds: [STATION_B.id, STATION_A.id, STATION_B.id], lastDay: null });

    expect(res.status).toBe(201);
    const { data } = db.apiClient.create.mock.calls[0][0];
    expect(data.deviceIds).toEqual([STATION_B.id, STATION_A.id]);
    expect(data.expiresAt).toBeNull();
    expect(res.body.data.apiKey.stations.map((s: { code: string }) => s.code)).toEqual(["WQMS-B", "WQMS-A"]);
  });

  it("records the new key in the audit log, without the key itself", async () => {
    const res = await request(app)
      .post(BASE)
      .set("Authorization", ADMIN)
      .send({ name: "Acme Data", allStations: false, stationIds: [STATION_A.id], lastDay: "2027-12-31" });

    expect(res.status).toBe(201);
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
    const entry = db.auditLog.create.mock.calls[0][0].data;
    expect(entry).toMatchObject({
      userId: ADMIN_ID,
      action: "API_KEY_CREATED",
      actionCategory: "API_ACCESS",
      entityType: "API_KEY",
      entityId: KEY_ID,
      newValue: { name: "Acme Data", keyPrefix: apiKeyPrefix(res.body.data.key), stations: "WQMS-A", lastDay: "2027-12-31" },
    });
    expect(JSON.stringify(entry)).not.toContain(res.body.data.key);
  });

  it("still creates the key when the audit log fails", async () => {
    db.auditLog.create.mockRejectedValue(new Error("audit table locked"));
    const res = await request(app).post(BASE).set("Authorization", ADMIN).send({ name: "Acme Data", allStations: true });
    expect(res.status).toBe(201);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("audit table locked"));
  });

  it.each([
    [{ name: "   ", allStations: true }, "who the key is for"],
    [{ name: "x".repeat(256), allStations: true }, "who the key is for"],
    [{ name: "Acme", allStations: false }, "Choose the stations"],
    [{ name: "Acme", allStations: false, stationIds: [] }, "Choose the stations"],
    [{ name: "Acme", allStations: true, stationIds: [STATION_A.id] }, "Choose the stations"],
    [{ name: "Acme", allStations: false, stationIds: ["WQMS-A"] }, "not a station ID"],
    [{ name: "Acme", allStations: false, stationIds: ["55555555-5555-4555-8555-555555555555"] }, "no longer exists"],
    [{ name: "Acme", allStations: true, lastDay: "2027-02-30" }, "a date such as 2027-12-31"],
    [{ name: "Acme", allStations: true, lastDay: "31/12/2027" }, "a date such as 2027-12-31"],
    [{ name: "Acme", allStations: true, lastDay: "2020-01-01" }, "already passed"],
    [{ name: "Acme", allStations: "yes" }, "allStations"],
    [{ allStations: true }, "name"],
    [{ name: "Acme", allStations: true, keyHash: "abc" }, "keyHash"],
  ])("refuses %j", async (body, message) => {
    const res = await request(app).post(BASE).set("Authorization", ADMIN).send(body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: expect.stringContaining(message) });
    expect(db.apiClient.create).not.toHaveBeenCalled();
  });

  it("answers an unexpected failure with a plain 500", async () => {
    db.apiClient.create.mockRejectedValue(new Error("connection refused at 10.0.0.5:5432"));
    const res = await request(app).post(BASE).set("Authorization", ADMIN).send({ name: "Acme", allStations: true });
    expect(res.status).toBe(500);
    expect(res.body.error).not.toContain("10.0.0.5");
    expect(logger.error).toHaveBeenCalled();
  });
});

describe("POST /api/api-keys/:id/revoke", () => {
  it("revokes an active key and records it", async () => {
    const revokedAt = new Date("2026-12-14T03:00:00.000Z");
    db.apiClient.updateMany.mockResolvedValue({ count: 1 });
    db.apiClient.findUnique.mockResolvedValue(storedKey({ revokedAt }));

    const res = await request(app).post(`${BASE}/${KEY_ID}/revoke`).set("Authorization", ADMIN);

    expect(res.status).toBe(200);
    expect(db.apiClient.updateMany).toHaveBeenCalledWith({
      where: { id: KEY_ID, revokedAt: null },
      data: { revokedAt: expect.any(Date), keyEncrypted: null },
    });
    expect(res.body.data).toMatchObject({ id: KEY_ID, status: "revoked", revokedAt: revokedAt.toISOString() });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: "API_KEY_REVOKED",
      entityId: KEY_ID,
      userId: ADMIN_ID,
    });
  });

  it("leaves an already revoked key as it was", async () => {
    db.apiClient.updateMany.mockResolvedValue({ count: 0 });
    db.apiClient.findUnique.mockResolvedValue(storedKey({ revokedAt: new Date("2026-12-01T00:00:00Z") }));

    const res = await request(app).post(`${BASE}/${KEY_ID}/revoke`).set("Authorization", ADMIN);

    expect(res.status).toBe(200);
    expect(res.body.data.revokedAt).toBe("2026-12-01T00:00:00.000Z");
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("answers 404 for a key that doesn't exist", async () => {
    db.apiClient.updateMany.mockResolvedValue({ count: 0 });
    db.apiClient.findUnique.mockResolvedValue(null);
    const res = await request(app).post(`${BASE}/${KEY_ID}/revoke`).set("Authorization", ADMIN);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: "No API key with that ID" });
  });

  it("answers 404 for an ID that isn't one, without asking the database", async () => {
    const res = await request(app).post(`${BASE}/not-an-id/revoke`).set("Authorization", ADMIN);
    expect(res.status).toBe(404);
    expect(db.apiClient.updateMany).not.toHaveBeenCalled();
  });
});
