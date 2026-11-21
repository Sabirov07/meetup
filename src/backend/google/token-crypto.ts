import "server-only";

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Encryption at rest for Google Meet OAuth tokens.
 *
 * AES-256-GCM with a random 96-bit IV per value. The key is derived with HKDF
 * from `GOOGLE_MEET_TOKEN_KEY` when set, otherwise from `AUTH_SECRET`, so no
 * extra secret is needed to get started — but a dedicated key can be rotated
 * without touching sessions.
 *
 * Stored format: `v1:<iv>:<tag>:<ciphertext>`, each part base64url. Anything
 * without the prefix is a legacy plaintext value written before encryption
 * existed; callers treat it as unusable and ask the person to reconnect.
 */

const PREFIX = "v1:";
const MIN_SECRET_LENGTH = 32;

export class TokenKeyNotConfiguredError extends Error {
  constructor() {
    super(
      "Google Meet token encryption is not configured. Set GOOGLE_MEET_TOKEN_KEY (or AUTH_SECRET) to a random value of at least 32 characters.",
    );
    this.name = "TokenKeyNotConfiguredError";
  }
}

function secret(): string | null {
  const dedicated = process.env.GOOGLE_MEET_TOKEN_KEY?.trim();
  if (dedicated && dedicated.length >= MIN_SECRET_LENGTH) return dedicated;
  const shared = process.env.AUTH_SECRET?.trim();
  if (shared && shared.length >= MIN_SECRET_LENGTH) return shared;
  return null;
}

export function isTokenKeyConfigured(): boolean {
  return secret() !== null;
}

let cached: { source: string; key: Buffer } | null = null;

function key(): Buffer {
  const source = secret();
  if (!source) throw new TokenKeyNotConfiguredError();
  if (cached?.source !== source) {
    const derived = hkdfSync("sha256", source, "meetup", "google-meet-oauth-tokens/v1", 32);
    cached = { source, key: Buffer.from(derived) };
  }
  return cached.key;
}

export function encryptToken(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function isEncryptedToken(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

/**
 * Returns null — never throws — for a legacy, tampered or foreign-key value,
 * so a rotated secret degrades to "reconnect" instead of a 500.
 */
export function decryptToken(stored: string | null | undefined): string | null {
  if (!stored || !isEncryptedToken(stored)) return null;
  const [ivPart, tagPart, dataPart] = stored.slice(PREFIX.length).split(":");
  if (!ivPart || !tagPart || dataPart === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivPart, "base64url"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof TokenKeyNotConfiguredError) throw error;
    return null;
  }
}
