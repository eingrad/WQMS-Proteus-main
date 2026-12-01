import axios from "axios";
import {
  getStorageItem,
  setStorageItem,
  removeStorageItem,
  STORAGE_KEYS,
} from "../utils/storage";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api";

// Create axios instance with base configuration
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
  },
});

// Request interceptor - Add auth token to all requests
api.interceptors.request.use(
  (config) => {
    const token = getStorageItem<string>(STORAGE_KEYS.ACCESS_TOKEN);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

const isOnLoginPage = () => window.location.pathname.includes("/login");

/** Clear the session and send the user to the login page (at most once). */
const forceLogout = () => {
  removeStorageItem(STORAGE_KEYS.ACCESS_TOKEN);
  removeStorageItem(STORAGE_KEYS.REFRESH_TOKEN);
  removeStorageItem(STORAGE_KEYS.USER);
  if (!isOnLoginPage()) {
    window.location.href = "/login";
  }
};

/**
 * The refresh currently in flight, shared by every request that hits a 401.
 *
 * The backend rotates refresh tokens: each one is revoked the moment it is
 * used. If several requests expire together (the dashboard polls from
 * multiple widgets at once) and each starts its own refresh with the same
 * token, only the first succeeds and the rest get 401 "revoked", which used
 * to log the user out. Sharing one refresh avoids that.
 */
let refreshInFlight: Promise<string> | null = null;

const refreshAccessToken = (): Promise<string> => {
  if (!refreshInFlight) {
    const refreshToken = getStorageItem<string>(STORAGE_KEYS.REFRESH_TOKEN);
    refreshInFlight = axios
      .post(`${API_BASE_URL}/auth/refresh`, { refreshToken })
      .then((response) => {
        const { accessToken, refreshToken: newRefreshToken } =
          response.data.data;
        setStorageItem(STORAGE_KEYS.ACCESS_TOKEN, accessToken);
        setStorageItem(STORAGE_KEYS.REFRESH_TOKEN, newRefreshToken);
        return accessToken as string;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
};

// Response interceptor - Handle errors globally
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Handle 401 Unauthorized - token expired
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isOnLoginPage()
    ) {
      originalRequest._retry = true; // Prevent infinite loops

      if (!getStorageItem<string>(STORAGE_KEYS.REFRESH_TOKEN)) {
        forceLogout();
        return Promise.reject(error);
      }

      // If the token has already been refreshed since this request was sent
      // (another request finished the refresh first), just retry with the
      // current token instead of spending the new refresh token.
      const currentToken = getStorageItem<string>(STORAGE_KEYS.ACCESS_TOKEN);
      const sentWith = originalRequest.headers?.Authorization;
      if (currentToken && sentWith && sentWith !== `Bearer ${currentToken}`) {
        return api(originalRequest);
      }

      try {
        await refreshAccessToken();
        // The request interceptor attaches the new access token.
        return api(originalRequest);
      } catch {
        // Refresh failed - session is over
        forceLogout();
      }
    }

    return Promise.reject(error);
  }
);

export default api;
