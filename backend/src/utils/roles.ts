/**
 * The roles a login can have (role_id in the roles table) and the groups the
 * routes allow. The web app's matching lists are in src/utils/roles.ts.
 */
export const ROLES = ["admin", "mbip_admin", "qa_qc", "technician", "user"] as const;

export type Role = (typeof ROLES)[number];

/**
 * Admin access to the web app's pages. "mbip_admin" is the council's
 * administrator: the same as "admin" except Calibration, which stays "admin"
 * and "technician" only (calibration.routes.ts).
 *
 * User accounts (/auth/register, /users) and station records (/devices) stay
 * "admin" only. The web app has no pages for them, and it keeps an mbip_admin
 * from making itself (or anyone else) a full admin.
 */
export const ADMIN_ROLES: Role[] = ["admin", "mbip_admin"];

/**
 * Every role except the plain "user". A user (the normal, view-only account)
 * only gets the Overview and Dashboard pages, so routes behind the other pages
 * (reports, alert history) are for these roles.
 */
export const STAFF_ROLES: Role[] = [...ADMIN_ROLES, "qa_qc", "technician"];
