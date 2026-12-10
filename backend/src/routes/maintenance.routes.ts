import { Router } from "express";
import * as maintenanceController from "../controllers/maintenance.controller";
import { authenticate, authorize } from "../middleware/auth";
import { ADMIN_ROLES } from "../utils/roles";

const router = Router();

// All routes require authentication
router.use(authenticate);

/**
 * Cross-device list (admin + technician)
 */
router.get(
  "/maintenance",
  authorize([...ADMIN_ROLES, "technician"]),
  maintenanceController.getAllMaintenance
);

/**
 * Device-specific maintenance routes
 */
router.post(
  "/devices/:deviceId/maintenance",
  authorize([...ADMIN_ROLES, "technician"]),
  maintenanceController.createMaintenance
);

router.get(
  "/devices/:deviceId/maintenance",
  authorize([...ADMIN_ROLES, "technician"]),
  maintenanceController.getMaintenanceLogs
);

router.get(
  "/devices/:deviceId/maintenance/active",
  authorize([...ADMIN_ROLES, "technician"]),
  maintenanceController.getActiveMaintenance
);

/**
 * Maintenance log-specific routes
 */
router.patch(
  "/maintenance/:logId/end",
  authorize([...ADMIN_ROLES, "technician"]),
  maintenanceController.endMaintenance
);

router.delete(
  "/maintenance/:logId",
  authorize([...ADMIN_ROLES, "technician"]),
  maintenanceController.deleteMaintenance
);

export default router;
