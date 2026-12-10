import { Router } from "express";
import * as thresholdController from "../controllers/alert-threshold.controller";
import * as historyController from "../controllers/alert-history.controller";
import * as notificationController from "../controllers/notification.controller";
import { authenticate, authorize } from "../middleware/auth";
import { ADMIN_ROLES, STAFF_ROLES } from "../utils/roles";

const router = Router();

// ========================================
// THRESHOLD MANAGEMENT (Admin roles)
// ========================================
router.get(
  "/thresholds",
  authenticate,
  authorize(ADMIN_ROLES),
  thresholdController.getThresholds,
);

router.get(
  "/thresholds/:id",
  authenticate,
  authorize(ADMIN_ROLES),
  thresholdController.getThresholdById,
);

router.post(
  "/thresholds",
  authenticate,
  authorize(ADMIN_ROLES),
  thresholdController.createThreshold,
);

router.put(
  "/thresholds/:id",
  authenticate,
  authorize(ADMIN_ROLES),
  thresholdController.updateThreshold,
);

router.delete(
  "/thresholds/:id",
  authenticate,
  authorize(ADMIN_ROLES),
  thresholdController.deleteThreshold,
);

router.patch(
  "/thresholds/:id/toggle",
  authenticate,
  authorize(ADMIN_ROLES),
  thresholdController.toggleThreshold,
);

// ========================================
// ALERT HISTORY (Staff roles; a plain "user" has no Alert History page)
// ========================================
router.get(
  "/history",
  authenticate,
  authorize(STAFF_ROLES),
  historyController.getAlertHistory,
);

router.get(
  "/history/:id",
  authenticate,
  authorize(STAFF_ROLES),
  historyController.getAlertById,
);

router.patch(
  "/history/:id/acknowledge",
  authenticate,
  authorize(STAFF_ROLES),
  historyController.acknowledgeAlert,
);

// ========================================
// NOTIFICATIONS (Per User, all roles: the bell in the top bar)
// ========================================
router.get(
  "/notifications",
  authenticate,
  notificationController.getNotifications,
);

router.get(
  "/notifications/unread-count",
  authenticate,
  notificationController.getUnreadCount,
);

router.patch(
  "/notifications/:id/read",
  authenticate,
  notificationController.markAsRead,
);

router.patch(
  "/notifications/read-all",
  authenticate,
  notificationController.markAllAsRead,
);

router.delete(
  "/notifications/:id",
  authenticate,
  notificationController.deleteNotification,
);

export default router;
