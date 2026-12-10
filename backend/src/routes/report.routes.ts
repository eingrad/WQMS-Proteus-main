import { Router } from "express";
import { authenticate, authorize } from "../middleware/auth";
import { STAFF_ROLES } from "../utils/roles";
import {
  generateReport,
  exportPDF,
  exportCSV,
  exportTXT,
  getAllReports,
  downloadReport,
  deleteReport,
} from "../controllers/report.controller";

const router = Router();

// All routes require a signed-in user with a staff role: a plain "user" has
// no Reports page.
router.use(authenticate, authorize(STAFF_ROLES));

// Generate report data
router.post("/generate", generateReport);

// Export as PDF
router.post("/export/pdf", exportPDF);

// Export as CSV
router.post("/export/csv", exportCSV);

// Export as TXT
router.post("/export/txt", exportTXT);

// Get all reports for current user
router.get("/", getAllReports);

// Download specific report
router.get("/:id/download", downloadReport);

// Delete specific report
router.delete("/:id", deleteReport);

export default router;
