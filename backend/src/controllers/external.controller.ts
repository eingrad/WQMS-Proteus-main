import { Request, Response } from "express";
import type { ApiClientContext } from "../middleware/apiKeyAuth";
import * as externalData from "../services/external-api/data.service";
import { parameterCatalog } from "../services/external-api/parameters";
import {
  averagesQuerySchema,
  latestQuerySchema,
  parseQuery,
  readingsQuerySchema,
} from "../services/external-api/query";
import { UnauthorizedError } from "../utils/errors";

/**
 * Third-party data API handlers (/api/external/v1, external.routes.ts).
 * Errors are thrown; the router turns them into JSON responses.
 */

/** The caller's API client, set by authenticateApiKey. */
const clientOf = (req: Request): ApiClientContext => {
  if (!req.apiClient) throw new UnauthorizedError("API key required");
  return req.apiClient;
};

/** GET /parameters */
export const listParameters = (_req: Request, res: Response): void => {
  res.json({ success: true, data: parameterCatalog() });
};

/** GET /stations */
export const listStations = async (req: Request, res: Response): Promise<void> => {
  res.json({ success: true, data: await externalData.listStations(clientOf(req)) });
};

/** GET /stations/:code */
export const getStation = async (req: Request, res: Response): Promise<void> => {
  const station = await externalData.getStation(clientOf(req), req.params.code);
  res.json({ success: true, data: station });
};

/** GET /stations/:code/readings/latest */
export const getLatestReading = async (req: Request, res: Response): Promise<void> => {
  const query = parseQuery(latestQuerySchema, req.query);
  const result = await externalData.getLatestReading(
    clientOf(req),
    req.params.code,
    query.parameters,
  );
  res.json({
    success: true,
    data: result.reading,
    meta: { station: result.station, parameters: query.parameters },
  });
};

/** GET /stations/:code/readings */
export const getReadings = async (req: Request, res: Response): Promise<void> => {
  const query = parseQuery(readingsQuerySchema, req.query);
  const result = await externalData.getReadings(clientOf(req), req.params.code, query);
  res.json({
    success: true,
    data: result.readings,
    meta: {
      station: result.station,
      from: query.from.toISOString(),
      to: query.to.toISOString(),
      parameters: query.parameters,
    },
    pagination: { limit: query.limit, nextCursor: result.nextCursor },
  });
};

/** GET /stations/:code/averages */
export const getAverages = async (req: Request, res: Response): Promise<void> => {
  const query = parseQuery(averagesQuerySchema, req.query);
  const result = await externalData.getAverages(clientOf(req), req.params.code, query);
  res.json({
    success: true,
    data: result.periods,
    meta: {
      station: result.station,
      interval: query.interval,
      from: query.from.toISOString(),
      to: query.to.toISOString(),
      parameters: query.parameters,
    },
  });
};
