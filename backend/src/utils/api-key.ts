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
