import api from "./api";
import type { ApiKey } from "./api-keys.service";
import { getStorageItem, STORAGE_KEYS } from "../utils/storage";

/**
 * The data API key an admin gave the signed-in account, shown on its My API
 * Key page (backend: GET /api/users/me/api-key and POST .../reveal). Any role
 * can be given one; accounts without one don't see the page in the menu.
 */

/** The account's key, as its My API Key page shows it. */
export interface MyApiKey extends ApiKey {
  /** The key itself can be shown: it works, and the server can read its copy. */
  canReveal: boolean;
}

/** The request in flight, shared by the menu and the page in one page load. */
let loading: Promise<MyApiKey | null> | null = null;

/**
 * The account's working key, else its newest one (to say it expired or was
 * revoked); null when it was never given one. Not the key itself.
 */
export const getMyApiKey = (): Promise<MyApiKey | null> => {
  loading ??= api
    .get("/users/me/api-key")
    .then((response) => {
      const key: MyApiKey | null = response.data.data ?? null;
      rememberHasApiKey(key !== null);
      return key;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
};

/** The key itself, while it works. */
export const revealMyApiKey = async (): Promise<string> => {
  const response = await api.post("/users/me/api-key/reveal");
  return response.data.data.key;
};

/**
 * Whether the account has a key, remembered for this browser tab so the menu
 * shows My API Key straight away on the next page instead of after a request.
 * Per account, as one tab can sign in as another. Holds no key.
 */
const hasKeyStorageName = (): string | null => {
  const user = getStorageItem<{ id?: string }>(STORAGE_KEYS.USER);
  return user?.id ? `hasApiKey:${user.id}` : null;
};

export const rememberedHasApiKey = (): boolean => {
  const name = hasKeyStorageName();
  try {
    return name !== null && sessionStorage.getItem(name) === "1";
  } catch {
    return false;
  }
};

const rememberHasApiKey = (hasKey: boolean): void => {
  const name = hasKeyStorageName();
  if (!name) return;
  try {
    sessionStorage.setItem(name, hasKey ? "1" : "0");
  } catch {
    // Storage full or blocked: the menu just waits for the request.
  }
};
