import { NextFunction, Request, Response, Router } from "express";
import logger from "../config/logger";
import * as external from "../controllers/external.controller";
import {
  authenticateApiKey,
  externalApiLimiter,
  limitConcurrentRequests,
} from "../middleware/apiKeyAuth";
import { AppError } from "../utils/errors";

/**
 * Third-party read-only data API, mounted at /api/external/v1 (index.ts).
 * Every request needs an API key (prisma/api-keys.ts). EXTERNAL_API.md is the
 * guide for the third parties. GET only: nothing here changes data.
 */
const router = Router();

// The answer depends on the key, so no shared cache (e.g. Cloudflare's) may
// keep a copy.
router.use((_req: Request, res: Response, next: NextFunction) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.use(authenticateApiKey, externalApiLimiter, limitConcurrentRequests);

router.get("/parameters", external.listParameters);
router.get("/stations", external.listStations);
router.get("/stations/:code", external.getStation);
router.get("/stations/:code/readings/latest", external.getLatestReading);
router.get("/stations/:code/readings", external.getReadings);
router.get("/stations/:code/averages", external.getAverages);

// Anything else under /api/external/v1 is answered here. Passed on, it would
// reach the web app's routers, which ask for a staff login instead.
router.use((req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: `Not found: ${req.method} ${req.originalUrl.split("?")[0]}`,
  });
});

// Errors as JSON. Unexpected ones are logged in full but answered with a
// plain 500, so database details never reach a third party.
router.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    const details = (err as { details?: unknown }).details;
    res.status(err.statusCode).json({
      success: false,
      error: err.message,
      ...(details !== undefined && { details }),
    });
    return;
  }
  logger.error({
    message: `External API error: ${err instanceof Error ? err.message : String(err)}`,
    stack: err instanceof Error ? err.stack : undefined,
    url: req.originalUrl,
    apiClientId: req.apiClient?.id,
  });
  res.status(500).json({ success: false, error: "Internal server error" });
});

export default router;
