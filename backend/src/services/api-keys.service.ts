import type { ApiClient } from "@prisma/client";
import prisma from "../config/database";
import logger from "../config/logger";
import { AuditAction, createAuditLog } from "./audit.service";
import {
  apiKeyEncryptionProblem,
  apiKeyPrefix,
  decryptApiKey,
  encryptApiKey,
  generateApiKey,
  hashApiKey,
} from "../utils/api-key";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../utils/errors";

/**
 * Keys for the third-party data API (/api/external/v1, EXTERNAL_API.md):
 * creating, listing and revoking them. Used by the dashboard's API Keys page
 * (routes/api-keys.routes.ts, "admin" only) and by the command-line tool
 * prisma/api-keys.ts. middleware/apiKeyAuth.ts checks the keys on requests.
 *
 * A key can be given to a user account: that account then sees it, and can
 * copy it any time, under "My API Key" (routes/user.routes.ts). Such a key is
 * also stored encrypted (utils/api-key.ts), and an account has at most one
 * working key.
 */

/** Malaysia is UTC+8 all year. */
export const MALAYSIA_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * When a key whose last day is `date` ("2027-12-31") stops working: midnight
 * at the end of that day, Malaysian time. null unless `date` is a real
 * calendar date written that way.
 */
export const endOfMalaysianDay = (date: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const dayStart = new Date(Date.UTC(year, month - 1, day));
  if (
    dayStart.getUTCFullYear() !== year ||
    dayStart.getUTCMonth() !== month - 1 ||
    dayStart.getUTCDate() !== day
  ) {
    return null;
  }
  return new Date(dayStart.getTime() + DAY_MS - MALAYSIA_UTC_OFFSET_MS);
};

/** The last day a key works ("2027-12-31", Malaysian time), from its expiry. */
export const lastMalaysianDay = (expiresAt: Date): string =>
  new Date(expiresAt.getTime() + MALAYSIA_UTC_OFFSET_MS - 1)
    .toISOString()
    .slice(0, 10);

export type ApiKeyStatus = "active" | "expired" | "revoked";

/** The same test middleware/apiKeyAuth.ts applies to each request. */
export const apiKeyStatus = (
  client: Pick<ApiClient, "revokedAt" | "expiresAt">,
  now: Date = new Date(),
): ApiKeyStatus => {
  if (client.revokedAt) return "revoked";
  if (client.expiresAt && client.expiresAt.getTime() <= now.getTime()) {
    return "expired";
  }
  return "active";
};

/** The user account a key was given to. */
export interface KeyAccount {
  id: string;
  name: string;
  email: string;
  /** false once deactivated: it can no longer sign in to see the key. */
  isActive: boolean;
}

/**
 * A key as lists show it. Only its hash is stored, and for a key given to an
 * account an encrypted copy, which only that account can have shown.
 */
export interface ApiKeySummary {
  id: string;
  /** Who the key is for. */
  name: string;
  /** The key's first characters, e.g. "wqms_Xb3k9Qp", to tell keys apart. */
  keyPrefix: string;
  status: ApiKeyStatus;
  /** Every station, including ones added later. */
  allStations: boolean;
  /**
   * The stations it may read when allStations is false. code and name are
   * null for a station that has since been deleted.
   */
  stations: { id: string; code: string | null; name: string | null }[];
  expiresAt: string | null;
  /** The last day it works, Malaysian time ("2027-12-31"); null: no end date. */
  lastDay: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  /** The account it was given to, which sees it under My API Key; null: none. */
  account: KeyAccount | null;
}

type StationInfo = { id: string; deviceCode: string; name: string };

/** The account each query loads with a key. */
const WITH_ACCOUNT = {
  user: { select: { id: true, fullName: true, email: true, isActive: true } },
} as const;

type ClientRow = ApiClient & {
  user?: { id: string; fullName: string; email: string; isActive: boolean } | null;
};

/** Keys that still work at `now`: not revoked, not expired. */
const workingAt = (now: Date) => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

const summarize = (
  client: ClientRow,
  stations: Map<string, StationInfo>,
): ApiKeySummary => ({
  id: client.id,
  name: client.name,
  keyPrefix: client.keyPrefix,
  status: apiKeyStatus(client),
  allStations: client.allStations,
  stations: client.allStations
    ? []
    : client.deviceIds.map((id) => ({
        id,
        code: stations.get(id)?.deviceCode ?? null,
        name: stations.get(id)?.name ?? null,
      })),
  expiresAt: client.expiresAt?.toISOString() ?? null,
  lastDay: client.expiresAt ? lastMalaysianDay(client.expiresAt) : null,
  revokedAt: client.revokedAt?.toISOString() ?? null,
  lastUsedAt: client.lastUsedAt?.toISOString() ?? null,
  createdAt: client.createdAt.toISOString(),
  account: client.user
    ? {
        id: client.user.id,
        name: client.user.fullName,
        email: client.user.email,
        isActive: client.user.isActive,
      }
    : null,
});

const stationsById = async (ids: string[]): Promise<Map<string, StationInfo>> => {
  if (ids.length === 0) return new Map();
  const devices = await prisma.device.findMany({
    where: { id: { in: ids } },
    select: { id: true, deviceCode: true, name: true },
  });
  return new Map(devices.map((d) => [d.id, d]));
};

/**
 * Records a change in the audit log. A failure there is logged but doesn't
 * undo the change, as elsewhere in the app.
 */
const audit = async (
  action: AuditAction,
  performedBy: string,
  client: ApiClient,
  reason: string,
  changes: { field: string; oldValue: unknown; newValue: unknown }[],
): Promise<void> => {
  try {
    await createAuditLog({
      action,
      performedBy,
      actionCategory: "API_ACCESS",
      entityType: "API_KEY",
      entityId: client.id,
      changes,
      metadata: { reason },
    });
  } catch (error) {
    logger.warn(
      `Could not write the audit log for API key ${client.keyPrefix}: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }
};

/** Every key, newest first. */
export const listApiKeys = async (): Promise<ApiKeySummary[]> => {
  const clients = await prisma.apiClient.findMany({
    orderBy: { createdAt: "desc" },
    include: WITH_ACCOUNT,
  });
  const stations = await stationsById([
    ...new Set(clients.flatMap((c) => (c.allStations ? [] : c.deviceIds))),
  ]);
  return clients.map((client) => summarize(client, stations));
};

export interface NewApiKey {
  /** Who the key is for, e.g. "Acme Data". */
  name: string;
  /** Every station, including ones added later. */
  allStations: boolean;
  /** The stations' device IDs; empty when allStations is true. */
  deviceIds: string[];
  /** When it stops working (see endOfMalaysianDay); null: until revoked. */
  expiresAt: Date | null;
  /**
   * The user account to give it to, which then sees it under My API Key.
   * Left out or null: none, and the key is returned to show once.
   */
  userId?: string | null;
}

/**
 * Creates a key. Returns the key itself, which can't be shown again: only its
 * hash is stored. A key given to an account is returned as null instead:
 * that account sees it under My API Key.
 */
export const createApiKey = async (
  input: NewApiKey,
  performedBy: string,
): Promise<{ key: string | null; apiKey: ApiKeySummary }> => {
  const name = input.name.trim();
  if (!name || name.length > 255) {
    throw new ValidationError("Enter who the key is for, in up to 255 characters");
  }

  const deviceIds = [...new Set(input.deviceIds)];
  if (input.allStations ? deviceIds.length > 0 : deviceIds.length === 0) {
    throw new ValidationError("Choose the stations the key may read, or all stations");
  }
  const invalidId = deviceIds.find((id) => !UUID_PATTERN.test(id));
  if (invalidId !== undefined) {
    throw new ValidationError(`"${invalidId}" is not a station ID`);
  }
  const stations = await stationsById(deviceIds);
  if (stations.size !== deviceIds.length) {
    throw new ValidationError("A chosen station no longer exists. Reload the page and try again.");
  }

  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) {
    throw new ValidationError("The last day has already passed");
  }

  const userId = input.userId ?? null;
  if (userId !== null) {
    if (!UUID_PATTERN.test(userId)) {
      throw new ValidationError("Choose the account from the list");
    }
    const problem = apiKeyEncryptionProblem();
    if (problem) {
      throw new AppError(
        `Keys can't be given to accounts yet: ${problem}. See DEPLOY.md, "Third-party data API keys".`,
        503,
      );
    }
  }

  const key = generateApiKey();
  const data = {
    name,
    keyPrefix: apiKeyPrefix(key),
    keyHash: hashApiKey(key),
    allStations: input.allStations,
    deviceIds,
    expiresAt: input.expiresAt,
  };
  const client: ClientRow =
    userId === null
      ? await prisma.apiClient.create({ data, include: WITH_ACCOUNT })
      : await prisma.$transaction(async (tx) => {
          // Lock the account, so it can't be given two keys at once
          const [account] = await tx.$queryRaw<{ full_name: string; is_active: boolean }[]>`
            SELECT full_name, is_active FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
          if (!account) {
            throw new ValidationError("That account no longer exists. Reload the page and try again.");
          }
          if (!account.is_active) {
            throw new ValidationError(`${account.full_name}'s account is deactivated`);
          }
          const working = await tx.apiClient.findFirst({
            where: { userId, ...workingAt(new Date()) },
            select: { keyPrefix: true },
          });
          if (working) {
            throw new ConflictError(
              `${account.full_name} already has a working key (${working.keyPrefix}…). Revoke it first.`,
            );
          }
          return tx.apiClient.create({
            data: { ...data, userId, keyEncrypted: encryptApiKey(key) },
            include: WITH_ACCOUNT,
          });
        });

  const apiKey = summarize(client, stations);
  const account = apiKey.account;
  await audit(
    AuditAction.API_KEY_CREATED,
    performedBy,
    client,
    `API key ${client.keyPrefix}… created for ${client.name}` +
      (account ? `, given to the account ${account.email}` : ""),
    [
      { field: "name", oldValue: null, newValue: client.name },
      ...(account ? [{ field: "account", oldValue: null, newValue: account.email }] : []),
      { field: "keyPrefix", oldValue: null, newValue: client.keyPrefix },
      {
        field: "stations",
        oldValue: null,
        newValue: client.allStations
          ? "all"
          : apiKey.stations.map((s) => s.code).join(", "),
      },
      { field: "lastDay", oldValue: null, newValue: apiKey.lastDay ?? "none" },
    ],
  );
  return { key: account ? null : key, apiKey };
};

/**
 * Revokes a key: it stops working with its next request. Revoking a key that
 * is already revoked changes nothing.
 */
export const revokeApiKey = async (
  id: string,
  performedBy: string,
): Promise<ApiKeySummary> => {
  if (!UUID_PATTERN.test(id)) throw new NotFoundError("No API key with that ID");

  // Only a key not yet revoked, so two revocations at once record one time.
  // A revoked key never works again: drop its encrypted copy.
  const { count } = await prisma.apiClient.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date(), keyEncrypted: null },
  });
  const client = await prisma.apiClient.findUnique({ where: { id }, include: WITH_ACCOUNT });
  if (!client) throw new NotFoundError("No API key with that ID");

  if (count > 0) {
    await audit(
      AuditAction.API_KEY_REVOKED,
      performedBy,
      client,
      `API key ${client.keyPrefix}… of ${client.name} revoked`,
      [{ field: "revokedAt", oldValue: null, newValue: client.revokedAt?.toISOString() }],
    );
  }
  return summarize(
    client,
    await stationsById(client.allStations ? [] : client.deviceIds),
  );
};

/** An account the admin may give a key to, on the API Keys page. */
export interface KeyAccountChoice extends KeyAccount {
  /** Its role, e.g. "user"; null if it has none. */
  role: string | null;
  /** It has a working key already, so can't be given another. */
  hasWorkingKey: boolean;
}

/** Every active account, by name, for the API Keys page's account picker. */
export const listKeyAccounts = async (): Promise<KeyAccountChoice[]> => {
  const users = await prisma.user.findMany({
    where: { isActive: true },
    select: {
      id: true,
      fullName: true,
      email: true,
      isActive: true,
      userRole: { select: { roleId: true } },
    },
    orderBy: { fullName: "asc" },
  });
  const working = await prisma.apiClient.findMany({
    where: { userId: { in: users.map((u) => u.id) }, ...workingAt(new Date()) },
    select: { userId: true },
  });
  const withKey = new Set(working.map((k) => k.userId));
  return users.map((u) => ({
    id: u.id,
    name: u.fullName,
    email: u.email,
    isActive: u.isActive,
    role: u.userRole?.roleId ?? null,
    hasWorkingKey: withKey.has(u.id),
  }));
};

/** The key given to an account, as its My API Key page shows it. */
export interface MyApiKey extends ApiKeySummary {
  /** The key itself can be shown: it works, and a readable copy is stored. */
  canReveal: boolean;
}

/**
 * The key given to the account: its working key, else its newest one (to
 * say it expired or was revoked). null when it was never given one. Not the
 * key itself: revealMyApiKey gives that.
 */
export const getMyApiKey = async (userId: string): Promise<MyApiKey | null> => {
  const newest = { orderBy: { createdAt: "desc" as const }, include: WITH_ACCOUNT };
  const client =
    (await prisma.apiClient.findFirst({ where: { userId, ...workingAt(new Date()) }, ...newest })) ??
    (await prisma.apiClient.findFirst({ where: { userId }, ...newest }));
  if (!client) return null;

  const summary = summarize(
    client,
    await stationsById(client.allStations ? [] : client.deviceIds),
  );
  return {
    ...summary,
    canReveal:
      summary.status === "active" &&
      client.keyEncrypted !== null &&
      apiKeyEncryptionProblem() === null,
  };
};

/** The account's working key itself, for its My API Key page to show. */
export const revealMyApiKey = async (userId: string): Promise<string> => {
  const client = await prisma.apiClient.findFirst({
    where: { userId, ...workingAt(new Date()) },
    orderBy: { createdAt: "desc" },
    include: WITH_ACCOUNT,
  });
  if (!client) throw new NotFoundError("You have no working API key");
  if (!client.user?.isActive) throw new ForbiddenError("This account is deactivated");

  const key = client.keyEncrypted ? decryptApiKey(client.keyEncrypted) : null;
  if (!key || hashApiKey(key) !== client.keyHash) {
    logger.warn(
      `API key ${client.keyPrefix}… can't be shown to its account: ${
        apiKeyEncryptionProblem() ??
        (client.keyEncrypted
          ? "its stored copy can't be read (was API_KEY_ENCRYPTION_SECRET changed?)"
          : "no copy of it is stored")
      }`,
    );
    throw new ConflictError("Your key can't be shown. Ask your administrator for a new one.");
  }
  logger.info(`API key ${client.keyPrefix}… shown to its account (${client.user.email})`);
  return key;
};
