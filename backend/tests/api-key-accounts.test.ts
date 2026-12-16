/**
 * API keys given to user accounts, with the database mocked: the admin gives
 * a key to an account (stored encrypted, not shown to the admin), the account
 * picker, and the account's own My API Key (GET /api/users/me/api-key and
 * POST .../reveal), including the refusals around the encryption secret.
 */
jest.mock("../src/config/database", () => ({
  __esModule: true,
  default: {
    apiClient: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
    },
    device: { findMany: jest.fn() },
    user: { findUnique: jest.fn(), findMany: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn(),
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
import { errorHandler } from "../src/middleware/errorHandler";
import {
  apiKeyPrefix,
  decryptApiKey,
  encryptApiKey,
  generateApiKey,
  hashApiKey,
} from "../src/utils/api-key";

/* eslint-disable @typescript-eslint/no-require-imports */
const { generateAccessToken } = require("../src/utils/jwt") as typeof import("../src/utils/jwt");
const apiKeysRoutes = (require("../src/routes/api-keys.routes") as typeof import("../src/routes/api-keys.routes")).default;
const userRoutes = (require("../src/routes/user.routes") as typeof import("../src/routes/user.routes")).default;
/* eslint-enable @typescript-eslint/no-require-imports */

const tx = {
  $queryRaw: jest.fn(),
  apiClient: { findFirst: jest.fn(), create: jest.fn() },
};

const db = prisma as unknown as {
  apiClient: {
    findMany: jest.Mock;
    findFirst: jest.Mock;
    create: jest.Mock;
    updateMany: jest.Mock;
    findUnique: jest.Mock;
  };
  device: { findMany: jest.Mock };
  user: { findUnique: jest.Mock; findMany: jest.Mock };
  auditLog: { create: jest.Mock };
  $transaction: jest.Mock;
};

const app = express();
app.use(express.json());
app.use("/api/api-keys", apiKeysRoutes);
app.use("/api/users", userRoutes);
app.use(errorHandler);

const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VIEWER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY_ID = "33333333-3333-4333-8333-333333333333";
const STATION_A = { id: "11111111-1111-4111-8111-111111111111", deviceCode: "WQMS-A", name: "Station A" };

const tokenFor = (role: string, userId = ADMIN_ID) =>
  `Bearer ${generateAccessToken({ userId, email: `${role}@example.com`, role })}`;
const ADMIN = tokenFor("admin");
const VIEWER = tokenFor("user", VIEWER_ID);

const VIEWER_ACCOUNT = { id: VIEWER_ID, fullName: "Viewer Test", email: "viewer@example.com", isActive: true };
const WITH_ACCOUNT = { user: { select: { id: true, fullName: true, email: true, isActive: true } } };
const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";

/** A stored api_clients row given to the viewer's account. */
const storedKey = (overrides: Record<string, unknown> = {}) => ({
  id: KEY_ID,
  name: "Viewer Test",
  keyPrefix: "wqms_Xb3k9Qp",
  keyHash: "f".repeat(64),
  allStations: false,
  deviceIds: [STATION_A.id],
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  createdAt: new Date("2026-12-01T02:00:00.000Z"),
  userId: VIEWER_ID,
  keyEncrypted: null,
  user: VIEWER_ACCOUNT,
  ...overrides,
});

/** A stored row for a real key, with its encrypted copy. */
const storedRealKey = (overrides: Record<string, unknown> = {}) => {
  const key = generateApiKey();
  return {
    key,
    row: storedKey({
      keyPrefix: apiKeyPrefix(key),
      keyHash: hashApiKey(key),
      keyEncrypted: encryptApiKey(key),
      ...overrides,
    }),
  };
};

const giveToViewer = (extra: Record<string, unknown> = {}) =>
  request(app)
    .post("/api/api-keys")
    .set("Authorization", ADMIN)
    .send({ name: "Viewer Test", allStations: false, stationIds: [STATION_A.id], lastDay: "2027-12-31", userId: VIEWER_ID, ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.API_KEY_ENCRYPTION_SECRET = SECRET;
  db.device.findMany.mockImplementation(async (args: { where?: { id?: { in?: string[] } } }) =>
    [STATION_A].filter((d) => args.where?.id?.in?.includes(d.id) ?? true),
  );
  db.user.findUnique.mockResolvedValue({ email: "admin@example.com", userRole: { roleId: "admin" } });
  db.auditLog.create.mockResolvedValue({});
  db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
  tx.$queryRaw.mockResolvedValue([{ full_name: "Viewer Test", is_active: true }]);
  tx.apiClient.findFirst.mockResolvedValue(null);
  tx.apiClient.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    ...storedKey(),
    ...data,
    id: KEY_ID,
    lastUsedAt: null,
    revokedAt: null,
    createdAt: new Date(),
    user: VIEWER_ACCOUNT,
  }));
  db.apiClient.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    ...storedKey({ userId: null, user: null }),
    ...data,
    id: KEY_ID,
    createdAt: new Date(),
  }));
});

afterAll(() => {
  delete process.env.API_KEY_ENCRYPTION_SECRET;
});

describe("giving a key to an account (POST /api/api-keys with userId)", () => {
  it("stores the key encrypted for the account and doesn't show it to the admin", async () => {
    const res = await giveToViewer();

    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.data.key).toBeNull();
    expect(res.body.data.apiKey).toMatchObject({
      name: "Viewer Test",
      status: "active",
      lastDay: "2027-12-31",
      account: { id: VIEWER_ID, name: "Viewer Test", email: "viewer@example.com", isActive: true },
    });
    expect(JSON.stringify(res.body)).not.toContain("keyEncrypted");

    expect(db.apiClient.create).not.toHaveBeenCalled();
    const { data, include } = tx.apiClient.create.mock.calls[0][0];
    expect(include).toEqual(WITH_ACCOUNT);
    expect(data).toMatchObject({ userId: VIEWER_ID, allStations: false, deviceIds: [STATION_A.id] });
    expect(data.keyEncrypted).toMatch(/^v1:[\w-]+:[\w-]+:[\w-]+$/);
    const key = decryptApiKey(data.keyEncrypted);
    expect(key).not.toBeNull();
    expect(hashApiKey(key!)).toBe(data.keyHash);
    expect(apiKeyPrefix(key!)).toBe(data.keyPrefix);
  });

  it("locks the account and checks it has no working key first", async () => {
    await giveToViewer();

    const [sql, ...values] = tx.$queryRaw.mock.calls[0];
    expect(sql.join("?")).toMatch(/FROM users WHERE id = \?::uuid FOR UPDATE/);
    expect(values).toEqual([VIEWER_ID]);
    expect(tx.apiClient.findFirst).toHaveBeenCalledWith({
      where: {
        userId: VIEWER_ID,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
      },
      select: { keyPrefix: true },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.apiClient.create.mock.invocationCallOrder[0]);
  });

  it("records the account in the audit log, without the key or its copy", async () => {
    await giveToViewer();

    const entry = db.auditLog.create.mock.calls[0][0].data;
    expect(entry).toMatchObject({
      action: "API_KEY_CREATED",
      newValue: { name: "Viewer Test", account: "viewer@example.com" },
    });
    expect(JSON.stringify(entry)).toContain("given to the account viewer@example.com");
    const { data } = tx.apiClient.create.mock.calls[0][0];
    expect(JSON.stringify(entry)).not.toContain(data.keyEncrypted);
    expect(JSON.stringify(entry)).not.toContain(decryptApiKey(data.keyEncrypted));
  });

  it("refuses an account that already has a working key", async () => {
    tx.apiClient.findFirst.mockResolvedValue({ keyPrefix: "wqms_Old1234" });

    const res = await giveToViewer();

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      success: false,
      error: "Viewer Test already has a working key (wqms_Old1234…). Revoke it first.",
    });
    expect(tx.apiClient.create).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it.each([
    ["isn't there", [], "That account no longer exists. Reload the page and try again."],
    ["is deactivated", [{ full_name: "Viewer Test", is_active: false }], "Viewer Test's account is deactivated"],
  ])("refuses an account that %s", async (_case, rows, message) => {
    tx.$queryRaw.mockResolvedValue(rows);

    const res = await giveToViewer();

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: message });
    expect(tx.apiClient.create).not.toHaveBeenCalled();
  });

  it("refuses an account ID that isn't one", async () => {
    const res = await giveToViewer({ userId: "viewer@example.com" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Choose the account from the list");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ["isn't set", undefined, "API_KEY_ENCRYPTION_SECRET isn't set on the server"],
    ["is too short", "short-secret", "API_KEY_ENCRYPTION_SECRET must be at least 32 characters"],
  ])("refuses with 503 while the secret %s", async (_case, secret, problem) => {
    if (secret === undefined) delete process.env.API_KEY_ENCRYPTION_SECRET;
    else process.env.API_KEY_ENCRYPTION_SECRET = secret;

    const res = await giveToViewer();

    expect(res.status).toBe(503);
    expect(res.body.error).toBe(
      `Keys can't be given to accounts yet: ${problem}. See DEPLOY.md, "Third-party data API keys".`,
    );
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.apiClient.create).not.toHaveBeenCalled();
  });

  it("still makes keys that aren't given to an account without the secret", async () => {
    delete process.env.API_KEY_ENCRYPTION_SECRET;

    const res = await giveToViewer({ userId: null });

    expect(res.status).toBe(201);
    expect(res.body.data.key).toMatch(/^wqms_/);
    expect(res.body.data.apiKey.account).toBeNull();
    const { data } = db.apiClient.create.mock.calls[0][0];
    expect(data).not.toHaveProperty("userId");
    expect(data).not.toHaveProperty("keyEncrypted");
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("the key list and the account picker", () => {
  it("shows which account each key was given to", async () => {
    db.apiClient.findMany.mockResolvedValue([storedKey(), storedKey({ id: "k2", userId: null, user: null })]);

    const res = await request(app).get("/api/api-keys").set("Authorization", ADMIN);

    expect(res.status).toBe(200);
    expect(res.body.data[0].account).toEqual({
      id: VIEWER_ID,
      name: "Viewer Test",
      email: "viewer@example.com",
      isActive: true,
    });
    expect(res.body.data[1].account).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain("keyEncrypted");
  });

  it("lists active accounts by name, saying which already have a working key", async () => {
    db.user.findMany.mockResolvedValue([
      { id: ADMIN_ID, fullName: "Administrator", email: "admin@example.com", isActive: true, userRole: { roleId: "admin" } },
      { id: VIEWER_ID, fullName: "Viewer Test", email: "viewer@example.com", isActive: true, userRole: { roleId: "user" } },
    ]);
    db.apiClient.findMany.mockResolvedValue([{ userId: VIEWER_ID }]);

    const res = await request(app).get("/api/api-keys/accounts").set("Authorization", ADMIN);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.data).toEqual([
      { id: ADMIN_ID, name: "Administrator", email: "admin@example.com", isActive: true, role: "admin", hasWorkingKey: false },
      { id: VIEWER_ID, name: "Viewer Test", email: "viewer@example.com", isActive: true, role: "user", hasWorkingKey: true },
    ]);
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { isActive: true }, orderBy: { fullName: "asc" } }),
    );
    expect(db.apiClient.findMany).toHaveBeenCalledWith({
      where: {
        userId: { in: [ADMIN_ID, VIEWER_ID] },
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
      },
      select: { userId: true },
    });
  });

  it.each(["mbip_admin", "qa_qc", "technician", "user"])("refuses the account picker to %s", async (role) => {
    const res = await request(app).get("/api/api-keys/accounts").set("Authorization", tokenFor(role));
    expect(res.status).toBe(403);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});

describe("GET /api/users/me/api-key", () => {
  it("asks for a login", async () => {
    const res = await request(app).get("/api/users/me/api-key");
    expect(res.status).toBe(401);
    expect(db.apiClient.findFirst).not.toHaveBeenCalled();
  });

  it("answers null for an account that was never given a key", async () => {
    db.apiClient.findFirst.mockResolvedValue(null);

    const res = await request(app).get("/api/users/me/api-key").set("Authorization", VIEWER);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: null });
    expect(db.apiClient.findFirst).toHaveBeenCalledTimes(2);
    for (const [args] of db.apiClient.findFirst.mock.calls) {
      expect(args.where.userId).toBe(VIEWER_ID);
    }
  });

  it("gives the working key's details, but not the key, to any role", async () => {
    const { key, row } = storedRealKey({ lastUsedAt: new Date("2026-12-15T01:00:00.000Z") });
    db.apiClient.findFirst.mockResolvedValueOnce(row);

    const res = await request(app).get("/api/users/me/api-key").set("Authorization", VIEWER);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.data).toMatchObject({
      id: KEY_ID,
      keyPrefix: apiKeyPrefix(key),
      status: "active",
      allStations: false,
      stations: [{ id: STATION_A.id, code: "WQMS-A", name: "Station A" }],
      lastUsedAt: "2026-12-15T01:00:00.000Z",
      canReveal: true,
    });
    const body = JSON.stringify(res.body);
    expect(body).not.toContain(key);
    expect(body).not.toContain("keyHash");
    expect(body).not.toContain("keyEncrypted");
    expect(db.apiClient.findFirst.mock.calls[0][0]).toMatchObject({
      where: { userId: VIEWER_ID, revokedAt: null },
      orderBy: { createdAt: "desc" },
    });
  });

  it("falls back to the newest key, to say it was revoked", async () => {
    db.apiClient.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(storedKey({ revokedAt: new Date("2026-12-10T01:00:00.000Z") }));

    const res = await request(app).get("/api/users/me/api-key").set("Authorization", VIEWER);

    expect(res.body.data).toMatchObject({ status: "revoked", canReveal: false });
    expect(db.apiClient.findFirst.mock.calls[1][0]).toEqual({
      where: { userId: VIEWER_ID },
      orderBy: { createdAt: "desc" },
      include: WITH_ACCOUNT,
    });
  });

  it("says an expired key can't be shown", async () => {
    db.apiClient.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(storedRealKey({ expiresAt: new Date("2026-01-01T16:00:00.000Z") }).row);

    const res = await request(app).get("/api/users/me/api-key").set("Authorization", VIEWER);

    expect(res.body.data).toMatchObject({ status: "expired", lastDay: "2026-01-01", canReveal: false });
  });

  it.each([
    ["the secret isn't set", () => delete process.env.API_KEY_ENCRYPTION_SECRET, {}],
    ["no copy is stored", () => undefined, { keyEncrypted: null }],
  ])("says a working key can't be shown when %s", async (_case, setUp, overrides) => {
    db.apiClient.findFirst.mockResolvedValueOnce(storedRealKey(overrides).row);
    setUp();

    const res = await request(app).get("/api/users/me/api-key").set("Authorization", VIEWER);

    expect(res.body.data).toMatchObject({ status: "active", canReveal: false });
  });
});

describe("POST /api/users/me/api-key/reveal", () => {
  it("gives the account its working key", async () => {
    const { key, row } = storedRealKey();
    db.apiClient.findFirst.mockResolvedValue(row);

    const res = await request(app).post("/api/users/me/api-key/reveal").set("Authorization", VIEWER);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({ success: true, data: { key } });
    expect(db.apiClient.findFirst).toHaveBeenCalledWith({
      where: {
        userId: VIEWER_ID,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
      },
      orderBy: { createdAt: "desc" },
      include: WITH_ACCOUNT,
    });
    const logged = JSON.stringify((logger.info as jest.Mock).mock.calls);
    expect(logged).toContain(`${apiKeyPrefix(key)}… shown to its account (viewer@example.com)`);
    expect(logged).not.toContain(key);
  });

  it("only ever looks up the signed-in account's own key", async () => {
    db.apiClient.findFirst.mockResolvedValue(null);

    await request(app)
      .post("/api/users/me/api-key/reveal")
      .set("Authorization", tokenFor("admin"))
      .send({ userId: VIEWER_ID });

    expect(db.apiClient.findFirst.mock.calls[0][0].where.userId).toBe(ADMIN_ID);
  });

  it("asks for a login", async () => {
    const res = await request(app).post("/api/users/me/api-key/reveal");
    expect(res.status).toBe(401);
  });

  it("answers 404 when the account has no working key", async () => {
    db.apiClient.findFirst.mockResolvedValue(null);

    const res = await request(app).post("/api/users/me/api-key/reveal").set("Authorization", VIEWER);

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: "You have no working API key" });
  });

  it("refuses a deactivated account", async () => {
    db.apiClient.findFirst.mockResolvedValue(storedRealKey({ user: { ...VIEWER_ACCOUNT, isActive: false } }).row);

    const res = await request(app).post("/api/users/me/api-key/reveal").set("Authorization", VIEWER);

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ success: false, error: "This account is deactivated" });
  });

  const CANT_SHOW = "Your key can't be shown. Ask your administrator for a new one.";

  it("answers 409 when the copy was locked with another secret", async () => {
    const { row } = storedRealKey();
    process.env.API_KEY_ENCRYPTION_SECRET = "another-secret-another-secret-another-secret";
    db.apiClient.findFirst.mockResolvedValue(row);

    const res = await request(app).post("/api/users/me/api-key/reveal").set("Authorization", VIEWER);

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ success: false, error: CANT_SHOW });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("was API_KEY_ENCRYPTION_SECRET changed?"));
  });

  it("answers 409 while the secret isn't set", async () => {
    const { row } = storedRealKey();
    delete process.env.API_KEY_ENCRYPTION_SECRET;
    db.apiClient.findFirst.mockResolvedValue(row);

    const res = await request(app).post("/api/users/me/api-key/reveal").set("Authorization", VIEWER);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe(CANT_SHOW);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("API_KEY_ENCRYPTION_SECRET isn't set"));
  });

  it("never gives out a copy that isn't the key the API checks", async () => {
    const { row } = storedRealKey();
    const other = storedRealKey().row;
    db.apiClient.findFirst.mockResolvedValue({ ...row, keyEncrypted: other.keyEncrypted });

    const res = await request(app).post("/api/users/me/api-key/reveal").set("Authorization", VIEWER);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe(CANT_SHOW);
    expect(JSON.stringify(res.body)).not.toContain("wqms_");
  });

  it("answers 409 for a key with no stored copy", async () => {
    db.apiClient.findFirst.mockResolvedValue(storedKey({ keyEncrypted: null }));

    const res = await request(app).post("/api/users/me/api-key/reveal").set("Authorization", VIEWER);

    expect(res.status).toBe(409);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("no copy of it is stored"));
  });
});
