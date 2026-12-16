import { Router } from "express";
import * as deviceController from "../controllers/device.controller";
import * as offlineController from "../controllers/device-offline.controller";
import { authenticate, authorize } from "../middleware/auth";

const router = Router();

// All device routes require authentication
router.use(authenticate);

/**
 * @route   GET /api/devices/stats
 * @desc    Get device statistics
 * @access  Private
 */
router.get("/stats", deviceController.getDeviceStats);

/**
 * @route   GET /api/devices
 * @desc    Get all devices (paginated, filtered)
 * @access  Private
 */
router.get("/", deviceController.getAllDevices);

/**
 * @route   GET /api/devices/:id
 * @desc    Get device by ID
 * @access  Private
 */
router.get("/:id", deviceController.getDeviceById);

/**
 * @route   POST /api/devices
 * @desc    Create new device
 * @access  Admin only
 */
router.post("/", authorize(["admin"]), deviceController.createDevice);

/**
 * @route   PUT /api/devices/:id
 * @desc    Update device
 * @access  Admin only
 */
router.put("/:id", authorize(["admin"]), deviceController.updateDevice);

/**
 * @route   DELETE /api/devices/:id
 * @desc    Delete device
 * @access  Admin only
 */
router.delete("/:id", authorize(["admin"]), deviceController.deleteDevice);

/**
 * "Show as offline" (services/offline-periods.service.ts). The "admin" role
 * only, not mbip_admin: every other role sees the station as offline with no
 * data, so none of them may see or change the switch.
 *
 * @route   GET  /api/devices/:id/offline  Whether it's shown as offline
 * @route   POST /api/devices/:id/offline  Show as offline from now
 * @route   POST /api/devices/:id/online   Bring back online from now
 * @access  Admin only
 */
router.get("/:id/offline", authorize(["admin"]), offlineController.getOfflineState);
router.post("/:id/offline", authorize(["admin"]), offlineController.showAsOffline);
router.post("/:id/online", authorize(["admin"]), offlineController.bringBackOnline);

export default router;
