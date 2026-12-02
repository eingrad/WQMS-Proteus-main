import rateLimit from "express-rate-limit";

/**
 * Per-IP request limits (in memory; one backend instance).
 *
 * In production the visitor's IP reaches us in X-Forwarded-For, set by nginx
 * from Cloudflare's CF-Connecting-IP, so TRUST_PROXY_HOPS=1 must be set
 * (docker-compose.prod.yml does). Without it every visitor would share
 * nginx's IP and one limit.
 */

/**
 * Failed logins: 20 per 15 minutes per IP. Successful logins don't count, so
 * an office full of users behind one IP isn't blocked. This is on top of the
 * per-account lockout (5 wrong passwords lock that account for 30 minutes).
 */
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    error: "Too many failed login attempts. Please try again in 15 minutes.",
  },
});

/**
 * All API requests: API_RATE_LIMIT_PER_MINUTE per IP (default 600). An open
 * dashboard makes about 15 a minute, so this only stops floods and scripts.
 */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.API_RATE_LIMIT_PER_MINUTE) || 600,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    error: "Too many requests. Please wait a minute and try again.",
  },
});
