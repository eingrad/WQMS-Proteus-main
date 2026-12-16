import api from "./api";

/**
 * Keys for the third-party data API (EXTERNAL_API.md, the API guide at
 * /data-api-guide.html). Only the "admin" role may manage them; the backend
 * refuses everyone else (backend/src/routes/api-keys.routes.ts). A key given
 * to a user account shows on that account's My API Key page
 * (my-api-key.service.ts).
 */

export type ApiKeyStatus = "active" | "expired" | "revoked";

/** The user account a key was given to. */
export interface KeyAccount {
  id: string;
  name: string;
  email: string;
  /** false once deactivated: it can no longer sign in to see the key. */
  isActive: boolean;
}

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
  /** The account it was given to, which sees it under My API Key; null: none. */
  account: KeyAccount | null;
}

export interface NewApiKey {
  name: string;
  allStations: boolean;
  /** Device IDs; empty when allStations is true. */
  stationIds: string[];
  /** "2027-12-31", Malaysian time; null: works until revoked. */
  lastDay: string | null;
  /** The account to give it to, which then sees it under My API Key. */
  userId: string | null;
}

/** An account the key may be given to. */
export interface KeyAccountChoice extends KeyAccount {
  /** Its role, e.g. "user"; null if it has none. */
  role: string | null;
  /** It has a working key already, so can't be given another. */
  hasWorkingKey: boolean;
}

/** Every key, newest first. */
export const getApiKeys = async (): Promise<ApiKey[]> => {
  const response = await api.get("/api-keys");
  return response.data.data;
};

/** Every active account, by name. */
export const getKeyAccounts = async (): Promise<KeyAccountChoice[]> => {
  const response = await api.get("/api-keys/accounts");
  return response.data.data;
};

/**
 * Creates a key. The response holds the key itself: the only time anyone
 * sees it, as only its hash is stored. For a key given to an account, key is
 * null instead: that account sees it under My API Key.
 */
export const createApiKey = async (
  input: NewApiKey,
): Promise<{ key: string | null; apiKey: ApiKey }> => {
  const response = await api.post("/api-keys", input);
  return response.data.data;
};

/** The key stops working with its next request. There is no undo. */
export const revokeApiKey = async (id: string): Promise<ApiKey> => {
  const response = await api.post(`/api-keys/${encodeURIComponent(id)}/revoke`);
  return response.data.data;
};
