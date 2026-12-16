import api from "./api";

/**
 * "Show as offline": the admin role can make a station look offline to
 * everyone else. While it's on, every other role sees the station as offline
 * with no data, and its alerts pause; readings are still stored, and the time
 * it was offline stays hidden from them afterwards. The backend refuses
 * these calls for every role but "admin" (backend/src/routes/device.routes.ts).
 */
export interface OfflineState {
  deviceId: string;
  offline: boolean;
  /** When the station was switched off (ISO), while it's offline. */
  since: string | null;
  /** Who switched it off, while it's offline. */
  startedBy: { name: string | null; email: string } | null;
  /** Its offline periods, newest first (at most 20). */
  periods: { startedAt: string; endedAt: string | null }[];
}

const path = (deviceId: string, action: "offline" | "online") =>
  `/devices/${encodeURIComponent(deviceId)}/${action}`;

export const getOfflineState = async (deviceId: string): Promise<OfflineState> => {
  const response = await api.get(path(deviceId, "offline"));
  return response.data.data;
};

export const showAsOffline = async (deviceId: string): Promise<OfflineState> => {
  const response = await api.post(path(deviceId, "offline"));
  return response.data.data;
};

export const bringBackOnline = async (deviceId: string): Promise<OfflineState> => {
  const response = await api.post(path(deviceId, "online"));
  return response.data.data;
};
