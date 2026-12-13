import { Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import prisma from "../config/database";
import logger from "../config/logger";
import { UnauthorizedError } from "../utils/errors";
import { hashApiKey, isWellFormedApiKey } from "../utils/api-key";

/**
 * API-key authentication for the third-party data API (/api/external/v1).
 * Keys are made with prisma/api-keys.ts; see EXTERNAL_API.md for callers.
 */

/** The third party a request's key belongs to, and what it may read. */
export interface ApiClientContext {
  id: string;
  name: string;
  keyPrefix: string;
  /** Every station, including ones added later. */
  allStations: boolean;
  /** The stations it may read when allStations is false. */
  deviceIds: string[];
}

declare global {
  namespace Express {
    interface Request {
      apiClient?: ApiClientContext;
    }
  }
}

/**
 * The key from "X-API-Key: <key>" or "Authorization: Bearer <key>". Never
 * from the query string: URLs end up in logs (requestLogger logs req.url).
 */
export const extractApiKey = (req: Request): string | null => {
  const header = req.headers["x-api-key"];
  if (typeof header === "string" && header.trim()) return header.trim();

  const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? "");
  return match ? match[1] : null;
};

/** Write last_used_at at most this often per key, not on every request. */
const LAST_USED_WRITE_INTERVAL_MS = 60 * 1000;
const lastUsedWrites = new Map<string, number>();

const recordKeyUse = (clientId: string): void => {
  const now = Date.now();
  if (now - (lastUsedWrites.get(clientId) ?? 0) < LAST_USED_WRITE_INTERVAL_MS) {
    return;
  }
  lastUsedWrites.set(clientId, now);
  prisma.apiClient
    .update({ where: { id: clientId }, data: { lastUsedAt: new Date(now) } })
    .catch((error: unknown) => {
      logger.warn(
        `Could not record API key use: ${error instanceof Error ? error.message : error}`,
      );
    });
};

/**
 * Accepts a request whose key exists and is neither revoked nor expired, and
 * puts its client on req.apiClient. Revoking or expiring a key takes effect
 * on the next request: nothing is cached.
 */
export const authenticateApiKey = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const key = extractApiKey(req);
  if (!key) {
    return next(
      new UnauthorizedError("API key required: send it in the X-API-Key header"),
    );
  }
  if (!isWellFormedApiKey(key)) {
    return next(new UnauthorizedError("Invalid API key"));
  }

  const client = await prisma.apiClient.findUnique({
    where: { keyHash: hashApiKey(key) },
  });
  if (!client) {
    return next(new UnauthorizedError("Invalid API key"));
  }
  if (client.revokedAt) {
    return next(new UnauthorizedError("This API key has been revoked"));
  }
  if (client.expiresAt && client.expiresAt.getTime() <= Date.now()) {
    return next(new UnauthorizedError("This API key has expired"));
  }

  req.apiClient = {
    id: client.id,
    name: client.name,
    keyPrefix: client.keyPrefix,
    allStations: client.allStations,
    deviceIds: client.deviceIds,
  };
  recordKeyUse(client.id);
  next();
};

/**
 * EXTERNAL_API_RATE_LIMIT_PER_MINUTE requests a minute per key (default 60),
 * counted in memory (one backend instance). Goes after authenticateApiKey.
 * The per-IP limit on all of /api (rateLimit.ts) applies as well, so responses
 * carry two RateLimit headers: this one is the policy named "api-key".
 */
export const externalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: () => Number(process.env.EXTERNAL_API_RATE_LIMIT_PER_MINUTE) || 60,
  keyGenerator: (req) => `api-client:${req.apiClient?.id}`,
  standardHeaders: "draft-8",
  identifier: "api-key",
  legacyHeaders: false,
  message: {
    success: false,
    error: "Too many requests for this API key. Please wait a minute and try again.",
  },
});

/** Requests one key may have in progress at the same time. */
export const MAX_CONCURRENT_REQUESTS_PER_KEY = 2;
const requestsInProgress = new Map<string, number>();

/**
 * Turns a key's request away (429) while two of its earlier ones are still
 * running. A year of daily averages takes seconds to work out, so a script
 * firing many at once could otherwise hold every database connection the
 * dashboard needs. Goes after authenticateApiKey.
 */
export const limitConcurrentRequests = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const id = req.apiClient?.id;
  if (!id) return next(new UnauthorizedError("API key required"));

  const running = requestsInProgress.get(id) ?? 0;
  if (running >= MAX_CONCURRENT_REQUESTS_PER_KEY) {
    res.set("Retry-After", "1");
    res.status(429).json({
      success: false,
      error: `This API key already has ${MAX_CONCURRENT_REQUESTS_PER_KEY} requests in progress. Wait for one to finish, then try again.`,
    });
    return;
  }

  requestsInProgress.set(id, running + 1);
  // "close" comes once per response: when it has been sent, or when the
  // client went away first.
  res.once("close", () => {
    const left = (requestsInProgress.get(id) ?? 1) - 1;
    if (left > 0) requestsInProgress.set(id, left);
    else requestsInProgress.delete(id);
  });
  next();
};
