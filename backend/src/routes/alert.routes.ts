import { Router } from "express";
import * as thresholdController from "../controllers/alert-threshold.controller";
import * as historyController from "../controllers/alert-history.controller";
import * as notificationController from "../controllers/notification.controller";
import { authenticate, authorize, STAFF_ROLES } from "../middleware/auth";

const router = Router();

// ========================================
// THRESHOLD MANAGEMENT (Admin Only)
// ========================================
router.get(
  "/thresholds",
  authenticate,
  authorize(["admin"]),
  thresholdController.getThresholds,
);

router.get(
  "/thresholds/:id",
  authenticate,
  authorize(["admin"]),
  thresholdController.getThresholdById,
);

router.post(
  "/thresholds",
  authenticate,
  authorize(["admin"]),
  thresholdController.createThreshold,
);

router.put(
  "/thresholds/:id",
  authenticate,
  authorize(["admin"]),
  thresholdController.updateThreshold,
);

router.delete(
  "/thresholds/:id",
  authenticate,
  authorize(["admin"]),
  thresholdController.deleteThreshold,
);

router.patch(
  "/thresholds/:id/toggle",
  authenticate,
  authorize(["admin"]),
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
