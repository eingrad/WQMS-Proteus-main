import type { ApiKeyStatus } from "../../services/api-keys.service";

/**
 * How the API Keys and My API Key pages show a data API key: its dates
 * (Malaysian time) and its status.
 */

/** The third-party guide, a static page served from public/. */
export const GUIDE_PATH = "/data-api-guide.html";

/** "2027-12-31" → "31 Dec 2027". */
export const formatDay = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** The date of a moment in Malaysian time, e.g. "14 Dec 2026". */
export const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kuala_Lumpur",
  });

/** A moment in Malaysian time, e.g. "14 Dec 2026, 10:32". */
export const formatTime = (iso: string): string =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });

export const STATUS_STYLE: Record<ApiKeyStatus, { label: string; chip: string; dot: string }> = {
  active: {
    label: "Active",
    chip: "border-emerald-200 bg-emerald-50 text-emerald-700",
    dot: "bg-emerald-500",
  },
  expired: {
    label: "Expired",
    chip: "border-amber-200 bg-amber-50 text-amber-700",
    dot: "bg-amber-500",
  },
  revoked: {
    label: "Revoked",
    chip: "border-slate-200 bg-slate-100 text-slate-600",
    dot: "bg-slate-400",
  },
};
