import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, KEY_LENGTH).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string) {
  try {
    if (!storedHash || typeof storedHash !== "string") return false;
    const parts = storedHash.split(":");
    if (parts.length !== 3) return false;
    const [scheme, salt, hash] = parts;

    if (scheme !== "scrypt" || !salt || !hash) return false;

    const expected = Buffer.from(hash, "hex");
    if (expected.length === 0) return false;
    const actual = scryptSync(password, salt, expected.length);

    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
