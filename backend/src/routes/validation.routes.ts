import { Router } from "express";
import * as validationController from "../controllers/validation.controller";
import * as approvalController from "../controllers/approval.controller";
import { authenticate, authorize } from "../middleware/auth";
import { ADMIN_ROLES } from "../utils/roles";

const router = Router();

// All validation routes require authentication
router.use(authenticate);

/**
 * @route   GET /api/validation/table-data
 * @desc    Get 1-minute data for validation table (QA/QC workflow)
 * @access  Private
 * @query   deviceId, startDate, endDate, page, limit
 */
router.get("/table-data", validationController.getValidationTableData);

/**
 * @route   POST /api/validation/request-flag
 * @desc    QC user submits flag request for admin approval
 * @access  Private (QA/QC, admin roles)
 */
router.post("/request-flag", authorize(["qa_qc", ...ADMIN_ROLES]), approvalController.requestFlag);

/**
 * @route   GET /api/validation/pending-approvals
 * @desc    Admin views pending flag approval requests
 * @access  Private (admin roles)
 */
router.get("/pending-approvals", authorize(ADMIN_ROLES), approvalController.getPendingApprovals);

/**
 * @route   GET /api/validation/all-approvals
 * @desc    Admin views all flag approval requests (with optional status filter)
 * @access  Private (admin roles)
 * @query   status (optional): 'all', 'pending', 'approved', 'rejected'
 */
router.get("/all-approvals", authorize(ADMIN_ROLES), approvalController.getAllApprovals);

/**
 * @route   GET /api/validation/my-requests
 * @desc    User views their own flag requests
 * @access  Private
 */
router.get("/my-requests", approvalController.getMyRequests);

/**
 * @route   POST /api/validation/approve-flag
 * @desc    Admin approves a flag request
 * @access  Private (admin roles)
 */
router.post("/approve-flag", authorize(ADMIN_ROLES), approvalController.approveFlag);

/**
 * @route   POST /api/validation/reject-flag
 * @desc    Admin rejects a flag request
 * @access  Private (admin roles)
 */
router.post("/reject-flag", authorize(ADMIN_ROLES), approvalController.rejectFlag);

export default router;
