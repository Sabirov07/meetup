import "server-only";

import { appUrlFor, normaliseOrigin } from "@/backend/app-url";
import { isTokenKeyConfigured } from "./token-crypto";

/**
 * Google Meet integration configuration.
 *
 * Nothing in this module ever runs with partial configuration. If credentials
 * are missing the rest of the product keeps working and the meeting surfaces
 * explain exactly what is absent — they never pretend a call succeeded.
 */

/**
 * Scopes requested at consent — the narrowest set that does the job.
 *
 *  - meetings.space.created — create meeting spaces, and read the conference
 *    records, participants and transcripts of spaces this app created.
 *    (Sensitive scope; accepted by spaces.create, conferenceRecords.list/get,
 *    participants.list, transcripts.list and transcripts.entries.list.)
 *  - openid + email — only to show which Google account is connected and to
 *    enforce GOOGLE_MEET_ALLOWED_DOMAINS.
 *
 * `meetings.space.readonly` (read *any* meeting the person can access) is
 * deliberately NOT requested: every meeting this app reads, it created.
 */
export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/meetings.space.created",
  "openid",
  "email",
] as const;

export const MEET_API_BASE = "https://meet.googleapis.com/v2";
const OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const OAUTH_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/**
 * The Meet consent flow's own callback. Separate from the sign-in callback
 * (`/api/auth/google/callback`), which belongs to a different OAuth client and
 * cannot tell the two flows apart safely.
 */
export const GOOGLE_MEET_CALLBACK_PATH = "/api/google/callback";

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authUrl: string;
  tokenUrl: string;
};

/**
 * Required for the Meet connection. These are the dedicated Meet OAuth client
 * — never the sign-in client (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`),
 * which this module does not read.
 */
const REQUIRED = ["GOOGLE_MEET_CLIENT_ID", "GOOGLE_MEET_CLIENT_SECRET"] as const;

/** The redirect URI: APP_URL + callback path, unless explicitly overridden. */
export function googleMeetRedirectUri(): string {
  const override = normaliseOrigin(process.env.GOOGLE_MEET_REDIRECT_URI)
    ? process.env.GOOGLE_MEET_REDIRECT_URI!.trim()
    : null;
  return override ?? appUrlFor(GOOGLE_MEET_CALLBACK_PATH).toString();
}

/** Returns null when the integration is not configured. Never throws. */
export function getGoogleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_MEET_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_MEET_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || !isTokenKeyConfigured()) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: googleMeetRedirectUri(),
    authUrl: OAUTH_AUTH_URL,
    tokenUrl: OAUTH_TOKEN_URL,
  };
}

export type IntegrationStatus = {
  configured: boolean;
  /** Which env vars are still missing, for the Settings page to display. */
  missing: string[];
};

/** Names only — values are never echoed anywhere. */
export function googleIntegrationStatus(): IntegrationStatus {
  const missing: string[] = REQUIRED.filter((name) => !process.env[name]?.trim());
  if (!isTokenKeyConfigured()) missing.push("GOOGLE_MEET_TOKEN_KEY or AUTH_SECRET");
  return { configured: missing.length === 0, missing };
}

/**
 * Optional allow-list of email domains (comma-separated, e.g. "fondau.com").
 * When set, both the Meetup account and the Google account being connected
 * must belong to one of them. Unset means any signed-in member may connect
 * their own Google account, as before.
 */
export function allowedMeetDomains(): string[] {
  return (process.env.GOOGLE_MEET_ALLOWED_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

export function isEmailAllowedForMeet(email: string | null | undefined): boolean {
  const domains = allowedMeetDomains();
  if (domains.length === 0) return true;
  const domain = email?.trim().toLowerCase().split("@")[1];
  return Boolean(domain && domains.includes(domain));
}

export function anthropicIntegrationStatus(): IntegrationStatus {
  const missing = process.env.ANTHROPIC_API_KEY ? [] : ["ANTHROPIC_API_KEY"];
  return { configured: missing.length === 0, missing };
}

/** Accepts the forms Google actually hands out for a Meet link. */
export function isMeetUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "meet.google.com" || url.hostname.endsWith(".meet.google.com"))
    );
  } catch {
    return false;
  }
}
