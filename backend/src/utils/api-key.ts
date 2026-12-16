import crypto from "crypto";

/**
 * API keys for the third-party data API (/api/external/v1, EXTERNAL_API.md).
 *
 * A key is "wqms_" followed by 43 random letters and digits (about 256 bits
 * of randomness). Only its SHA-256 hash is stored. A key this random can't be
 * guessed or worked back from its hash, so a fast hash is enough and each
 * request costs one indexed lookup. (Slow hashes such as bcrypt are for
 * passwords, which people choose and which are therefore guessable.)
 */

export const API_KEY_PREFIX = "wqms_";

const KEY_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const KEY_RANDOM_LENGTH = 43; // 43 × log2(62) ≈ 256 bits
const API_KEY_PATTERN = new RegExp(
  `^${API_KEY_PREFIX}[A-Za-z0-9]{${KEY_RANDOM_LENGTH}}$`,
);

/** How much of a key is kept to tell keys apart, e.g. "wqms_Xb3k9Qp". */
export const KEY_PREFIX_LENGTH = API_KEY_PREFIX.length + 7;

/** A new random API key. */
export const generateApiKey = (): string => {
  let key = API_KEY_PREFIX;
  for (let i = 0; i < KEY_RANDOM_LENGTH; i++) {
    key += KEY_ALPHABET[crypto.randomInt(KEY_ALPHABET.length)];
  }
  return key;
};

/** What the database stores for a key: its SHA-256 hash, as 64 hex digits. */
export const hashApiKey = (key: string): string =>
  crypto.createHash("sha256").update(key, "utf8").digest("hex");

/** The first characters of a key, shown in lists and logs. */
export const apiKeyPrefix = (key: string): string =>
  key.slice(0, KEY_PREFIX_LENGTH);

/** True when the value has the shape of a key (checked before any lookup). */
export const isWellFormedApiKey = (value: string): boolean =>
  API_KEY_PATTERN.test(value);

/**
 * A key given to a user account is also stored encrypted, so that account
 * can see it again under "My API Key" (the hash still checks each request).
 * AES-256-GCM, with a key derived from API_KEY_ENCRYPTION_SECRET (.env.prod:
 * at least 32 characters, e.g. from `openssl rand -hex 32`). Without that
 * secret, keys can't be given to accounts. Changing it later stops no key
 * working, but their accounts can no longer see them.
 */
const ENCRYPTED_FORMAT = "v1";
const MIN_SECRET_LENGTH = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

const encryptionSecret = (): string =>
  (process.env.API_KEY_ENCRYPTION_SECRET ?? "").trim();

/** Why keys can't be given to accounts on this server; null if they can. */
export const apiKeyEncryptionProblem = (): string | null => {
  const secret = encryptionSecret();
  if (!secret) return "API_KEY_ENCRYPTION_SECRET isn't set on the server";
  if (secret.length < MIN_SECRET_LENGTH) {
    return `API_KEY_ENCRYPTION_SECRET must be at least ${MIN_SECRET_LENGTH} characters`;
  }
  return null;
};

const encryptionKey = (): Buffer | null =>
  apiKeyEncryptionProblem() === null
    ? crypto.createHash("sha256").update(encryptionSecret(), "utf8").digest()
    : null;

/** The key, encrypted for storage: "v1:<iv>:<tag>:<ciphertext>", base64url. */
export const encryptApiKey = (key: string): string => {
  const secret = encryptionKey();
  if (!secret) throw new Error(apiKeyEncryptionProblem() ?? "No encryption key");
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", secret, iv, {
    authTagLength: TAG_BYTES,
  });
  const encrypted = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return [ENCRYPTED_FORMAT, iv, cipher.getAuthTag(), encrypted]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(":");
};

/**
 * The key back from encryptApiKey's result. null when it can't be read: no
 * secret, a different secret, or a damaged value.
 */
export const decryptApiKey = (stored: string): string | null => {
  const secret = encryptionKey();
  const parts = stored.split(":");
  if (!secret || parts.length !== 4 || parts[0] !== ENCRYPTED_FORMAT) return null;
  try {
    const [iv, tag, encrypted] = parts.slice(1).map((p) => Buffer.from(p, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", secret, iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
};
