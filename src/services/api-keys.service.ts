import api from "./api";

/**
 * Keys for the third-party data API (EXTERNAL_API.md, the API guide at
 * /data-api-guide.html). Only the "admin" role may manage them; the backend
 * refuses everyone else (backend/src/routes/api-keys.routes.ts).
 */

export type ApiKeyStatus = "active" | "expired" | "revoked";

export interface ApiKey {
  id: string;
  /** Who the key is for. */
  name: string;
  /** The key's first characters, e.g. "wqms_Xb3k9Qp", to tell keys apart. */
  keyPrefix: string;
  status: ApiKeyStatus;
  /** Every station, including ones added later. */
  allStations: boolean;
  /**
   * The stations it may read when allStations is false. code and name are
   * null for a station that has since been deleted.
   */
  stations: { id: string; code: string | null; name: string | null }[];
  expiresAt: string | null;
  /** The last day it works, Malaysian time ("2027-12-31"); null: no end date. */
  lastDay: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface NewApiKey {
  name: string;
  allStations: boolean;
  /** Device IDs; empty when allStations is true. */
  stationIds: string[];
  /** "2027-12-31", Malaysian time; null: works until revoked. */
  lastDay: string | null;
}

/** Every key, newest first. */
export const getApiKeys = async (): Promise<ApiKey[]> => {
  const response = await api.get("/api-keys");
  return response.data.data;
};

/**
 * Creates a key. The response holds the key itself: the only time anyone
 * sees it, as only its hash is stored.
 */
export const createApiKey = async (
  input: NewApiKey,
): Promise<{ key: string; apiKey: ApiKey }> => {
  const response = await api.post("/api-keys", input);
  return response.data.data;
};

/** The key stops working with its next request. There is no undo. */
export const revokeApiKey = async (id: string): Promise<ApiKey> => {
  const response = await api.post(`/api-keys/${encodeURIComponent(id)}/revoke`);
  return response.data.data;
};
