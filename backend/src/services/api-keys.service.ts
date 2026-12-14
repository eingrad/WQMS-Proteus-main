import type { ApiClient } from "@prisma/client";
import prisma from "../config/database";
import logger from "../config/logger";
import { AuditAction, createAuditLog } from "./audit.service";
import { apiKeyPrefix, generateApiKey, hashApiKey } from "../utils/api-key";
import { NotFoundError, ValidationError } from "../utils/errors";

/**
 * Keys for the third-party data API (/api/external/v1, EXTERNAL_API.md):
 * creating, listing and revoking them. Used by the dashboard's API Keys page
 * (routes/api-keys.routes.ts, "admin" only) and by the command-line tool
 * prisma/api-keys.ts. middleware/apiKeyAuth.ts checks the keys on requests.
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

/** A key as lists show it. The key itself is never stored, only its hash. */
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
}

type StationInfo = { id: string; deviceCode: string; name: string };

const summarize = (
  client: ApiClient,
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
}

/**
 * Creates a key. Returns the key itself, which can't be shown again: only its
 * hash is stored.
 */
export const createApiKey = async (
  input: NewApiKey,
  performedBy: string,
): Promise<{ key: string; apiKey: ApiKeySummary }> => {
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

  const key = generateApiKey();
  const client = await prisma.apiClient.create({
    data: {
      name,
      keyPrefix: apiKeyPrefix(key),
      keyHash: hashApiKey(key),
      allStations: input.allStations,
      deviceIds,
      expiresAt: input.expiresAt,
    },
  });

  const apiKey = summarize(client, stations);
  await audit(
    AuditAction.API_KEY_CREATED,
    performedBy,
    client,
    `API key ${client.keyPrefix}… created for ${client.name}`,
    [
      { field: "name", oldValue: null, newValue: client.name },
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
  return { key, apiKey };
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
  const { count } = await prisma.apiClient.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  const client = await prisma.apiClient.findUnique({ where: { id } });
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
