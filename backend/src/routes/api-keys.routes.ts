import { Router, Request, Response, NextFunction } from "express";
import * as apiKeysController from "../controllers/api-keys.controller";
import logger from "../config/logger";
import { authenticate, authorize } from "../middleware/auth";
import { AppError } from "../utils/errors";

/**
 * Managing the third-party data API's keys (the dashboard's API Keys page).
 * "admin" only: not "mbip_admin", the council's administrator, since a key
 * gives another organisation's systems access to the station data.
 */
const router = Router();

router.use(authenticate, authorize(["admin"]));

// A new key is in the response body: never keep these in a cache.
router.use((_req: Request, res: Response, next: NextFunction) => {
  res.set("Cache-Control", "no-store");
  next();
});

/**
 * @route   GET /api/api-keys
 * @desc    Every key, newest first
 * @access  Admin only
 */
router.get("/", apiKeysController.listApiKeys);

/**
 * @route   GET /api/api-keys/accounts
 * @desc    The active accounts a key may be given to
 * @access  Admin only
 */
router.get("/accounts", apiKeysController.listKeyAccounts);

/**
 * @route   POST /api/api-keys
 * @desc    Create a key: { name, allStations, stationIds, lastDay, userId }
 * @access  Admin only
 */
router.post("/", apiKeysController.createApiKey);

/**
 * @route   POST /api/api-keys/:id/revoke
 * @desc    Revoke a key
 * @access  Admin only
 */
router.post("/:id/revoke", apiKeysController.revokeApiKey);

router.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ success: false, error: err.message });
    return;
  }
  logger.error({
    message: `API key management error: ${err instanceof Error ? err.message : String(err)}`,
    stack: err instanceof Error ? err.stack : undefined,
    url: req.originalUrl,
  });
  res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
});

export default router;
