import "server-only";

import { timingSafeEqual } from "node:crypto";
import type { PendingAuthorization } from "./oauth";

/**
 * The Meet flow's in-flight state: anti-CSRF `state`, the PKCE verifier and
 * the user who started it. httpOnly, 10 minutes, scoped to the Meet routes,
 * and a different name from the sign-in flow's cookie so the two flows can
 * never consume each other's state.
 */
export const GOOGLE_MEET_FLOW_COOKIE = "google_meet_oauth";

export const flowCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/api/google",
  maxAge: 600,
};

export function serialiseFlow(pending: PendingAuthorization): string {
  return Buffer.from(JSON.stringify(pending), "utf8").toString("base64url");
}

export function parseFlow(raw: string | undefined): PendingAuthorization | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<PendingAuthorization>;
    if (
      typeof value.state !== "string" ||
      typeof value.codeVerifier !== "string" ||
      typeof value.userId !== "string"
    ) {
      return null;
    }
    return { state: value.state, codeVerifier: value.codeVerifier, userId: value.userId };
  } catch {
    return null;
  }
}

export function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
