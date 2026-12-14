import { Request, Response } from "express";
import { z } from "zod";
import * as apiKeys from "../services/api-keys.service";
import { ValidationError } from "../utils/errors";

/**
 * The dashboard's API Keys page: keys for the third-party data API
 * (EXTERNAL_API.md). "admin" only, see routes/api-keys.routes.ts.
 */

const newKeySchema = z
  .object({
    name: z.string(),
    allStations: z.boolean(),
    /** Device IDs of the stations; empty when allStations is true. */
    stationIds: z.array(z.string()).max(1000).default([]),
    /** The last day the key works ("2027-12-31", Malaysian time); null: until revoked. */
    lastDay: z.string().nullable().default(null),
  })
  .strict();

/** GET /api/api-keys: every key, newest first. */
export const listApiKeys = async (_req: Request, res: Response) => {
  res.json({ success: true, data: await apiKeys.listApiKeys() });
};

/**
 * POST /api/api-keys: creates a key. The response holds the key itself, the
 * only time it is shown.
 */
export const createApiKey = async (req: Request, res: Response) => {
  const parsed = newKeySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; "),
    );
  }
  const { name, allStations, stationIds, lastDay } = parsed.data;

  let expiresAt: Date | null = null;
  if (lastDay !== null) {
    expiresAt = apiKeys.endOfMalaysianDay(lastDay);
    if (!expiresAt) {
      throw new ValidationError("The last day must be a date such as 2027-12-31");
    }
  }

  const { key, apiKey } = await apiKeys.createApiKey(
    { name, allStations, deviceIds: stationIds, expiresAt },
    req.user!.userId,
  );
  res.status(201).json({ success: true, data: { key, apiKey } });
};

/** POST /api/api-keys/:id/revoke: the key stops working with its next request. */
export const revokeApiKey = async (req: Request, res: Response) => {
  const apiKey = await apiKeys.revokeApiKey(String(req.params.id), req.user!.userId);
  res.json({ success: true, data: apiKey });
};
