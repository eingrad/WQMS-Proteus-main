import { getStorageItem, STORAGE_KEYS } from "./storage";

/**
 * Known role IDs, as created by backend/prisma/seed.ts. The backend's lists
 * are in backend/src/utils/roles.ts.
 */
export type UserRole = "admin" | "mbip_admin" | "qa_qc" | "technician" | "user";

export const ALL_ROLES: UserRole[] = ["admin", "mbip_admin", "qa_qc", "technician", "user"];

/**
 * Admin access. "mbip_admin" is the council's administrator: every page an
 * admin has except Calibration and API Keys.
 */
const ADMIN_ROLES: UserRole[] = ["admin", "mbip_admin"];

/**
 * Every role except the plain "user". A user (the normal, view-only account)
 * gets only the Overview and Dashboard pages. The backend refuses the same
 * role for reports and alert history.
 */
export const STAFF_ROLES: UserRole[] = [...ADMIN_ROLES, "qa_qc", "technician"];

/**
 * Who may open each page. A page that isn't listed here (such as a new one)
 * is for STAFF_ROLES only, so a plain user never sees it by accident.
 */
const PAGE_ROLES: Record<string, UserRole[]> = {
  "/overview": ALL_ROLES,
  "/dashboard": ALL_ROLES,
  "/data-approval": [...ADMIN_ROLES, "qa_qc"],
  "/maintenance": [...ADMIN_ROLES, "technician"],
  "/calibration": ["admin", "technician"],
  // Keys for the third-party data API. The backend allows the same role only.
  "/data-api-keys": ["admin"],
  // The data API key an admin gave the account, if any. The menu shows it
  // only to accounts that have one (components/widgets/Sidebar.tsx).
  "/my-api-key": ALL_ROLES,
};

/** Map display names (roleName) to roleId for resilient matching */
const ROLE_NAME_MAP: Record<string, UserRole> = {
  administrator: "admin",
  admin: "admin",
  "mbip administrator": "mbip_admin",
  mbip_admin: "mbip_admin",
  "qa/qc": "qa_qc",
  qa_qc: "qa_qc",
  technician: "technician",
  user: "user",
};

/** The role fields of the user object saved at login. */
interface StoredUser {
  role?: string;
  roleName?: string;
  userRole?: { roleId?: string; role?: { roleName?: string } };
}

/**
 * The signed-in user's role, read from storage. Checks roleId first, then the
 * role's display name. Falls back to "user", the most restricted role.
 */
export function getUserRole(): UserRole {
  try {
    const parsed = getStorageItem<StoredUser>(STORAGE_KEYS.USER);
    if (!parsed) return "user";

    const roleId = parsed.role || parsed.userRole?.roleId;
    if (roleId && ALL_ROLES.includes(roleId as UserRole)) return roleId as UserRole;

    const roleName = parsed.roleName || parsed.userRole?.role?.roleName;
    if (roleName) {
      const mapped = ROLE_NAME_MAP[roleName.toLowerCase()];
      if (mapped) return mapped;
    }

    // roleId may itself be a display name
    if (roleId) {
      const mapped = ROLE_NAME_MAP[roleId.toLowerCase()];
      if (mapped) return mapped;
    }

    if (roleId || roleName) {
      console.warn(
        `[roles] Unrecognized role: roleId="${roleId}", roleName="${roleName}". Falling back to "user".`,
      );
    }
    return "user";
  } catch {
    return "user";
  }
}

/** Whether `role` (default: the signed-in user's) may open the page at `path`. */
export function canAccess(path: string, role: UserRole = getUserRole()): boolean {
  return (PAGE_ROLES[path] ?? STAFF_ROLES).includes(role);
}
