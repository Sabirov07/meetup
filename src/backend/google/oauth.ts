import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { db } from "@/backend/db";
import {
  GOOGLE_SCOPES,
  OAUTH_REVOKE_URL,
  getGoogleConfig,
  isEmailAllowedForMeet,
} from "./config";
import { decryptToken, encryptToken, isEncryptedToken } from "./token-crypto";

/**
 * Google Meet connection: OAuth 2.0 authorisation-code flow with PKCE,
 * offline access and refresh tokens, using the dedicated Meet OAuth client
 * (`GOOGLE_MEET_CLIENT_ID` / `GOOGLE_MEET_CLIENT_SECRET`).
 *
 * Completely separate from "Continue with Google" (`./identity.ts`), which
 * uses the sign-in client and stores nothing.
 *
 * Tokens live in `google_accounts`, encrypted with AES-256-GCM, and are only
 * ever read by server code. None of them is selected into a client component,
 * a server action's return value, an error message or a log line.
 */

export class GoogleNotConfiguredError extends Error {
  constructor() {
    super(
      "Google Meet is not configured. Set GOOGLE_MEET_CLIENT_ID, GOOGLE_MEET_CLIENT_SECRET and AUTH_SECRET (or GOOGLE_MEET_TOKEN_KEY).",
    );
    this.name = "GoogleNotConfiguredError";
  }
}

export class GoogleNotConnectedError extends Error {
  constructor() {
    super("This account has not connected Google Meet yet.");
    this.name = "GoogleNotConnectedError";
  }
}

/** The stored grant can no longer be used — the person must reconnect. */
export class GoogleReconnectRequiredError extends Error {
  constructor() {
    super("Google Meet authorisation has expired or was revoked. Reconnect it in Settings.");
    this.name = "GoogleReconnectRequiredError";
  }
}

/** The Meetup or Google account is outside GOOGLE_MEET_ALLOWED_DOMAINS. */
export class GoogleMeetNotPermittedError extends Error {
  constructor() {
    super("This account is not permitted to connect Google Meet.");
    this.name = "GoogleMeetNotPermittedError";
  }
}

/** A token-endpoint failure. Carries Google's error code only, never a body. */
export class GoogleTokenError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`Google rejected the token request (${status}${code ? `: ${code}` : ""}).`);
    this.name = "GoogleTokenError";
  }
}

// ---------------------------------------------------------------------------
// Authorisation request
// ---------------------------------------------------------------------------

export type PendingAuthorization = {
  state: string;
  codeVerifier: string;
  /** The Meetup user who started the flow; checked again on the way back. */
  userId: string;
};

export function createPendingAuthorization(userId: string): PendingAuthorization {
  return {
    state: randomBytes(24).toString("base64url"),
    // RFC 7636: 43–128 chars from the unreserved set. 48 bytes → 64 chars.
    codeVerifier: randomBytes(48).toString("base64url"),
    userId,
  };
}

function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildAuthUrl(pending: PendingAuthorization, loginHint?: string): string {
  const config = getGoogleConfig();
  if (!config) throw new GoogleNotConfiguredError();

  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    // Needed to receive a refresh token at all.
    access_type: "offline",
    // Forces the consent screen so a refresh token is re-issued even if the
    // person has authorised before (e.g. when reconnecting).
    prompt: "consent",
    state: pending.state,
    code_challenge: codeChallenge(pending.codeVerifier),
    code_challenge_method: "S256",
  });
  if (loginHint) params.set("login_hint", loginHint);

  return `${config.authUrl}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Token endpoint
// ---------------------------------------------------------------------------

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
  id_token?: string;
};

async function postToken(body: Record<string, string>): Promise<TokenResponse> {
  const config = getGoogleConfig();
  if (!config) throw new GoogleNotConfiguredError();

  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...body,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    // Only the machine-readable error code is kept. The body is never logged
    // or surfaced as a whole.
    let code = "";
    try {
      const parsed = (await response.json()) as { error?: unknown };
      if (typeof parsed.error === "string") code = parsed.error.slice(0, 64);
    } catch {
      /* not JSON — nothing to keep */
    }
    throw new GoogleTokenError(response.status, code);
  }
  return (await response.json()) as TokenResponse;
}

/** Reads the email claim. The ID token came straight from Google over TLS. */
function emailFromIdToken(idToken: string | undefined, clientId: string): string | null {
  if (!idToken) return null;
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      aud?: string;
      email?: string;
      email_verified?: boolean;
    };
    if (claims.aud !== clientId) return null;
    if (claims.email_verified === false) return null;
    return claims.email?.trim().toLowerCase() ?? null;
  } catch {
    return null;
  }
}

async function revokeRaw(token: string): Promise<void> {
  try {
    await fetch(OAUTH_REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      cache: "no-store",
    });
  } catch {
    // Best effort: the local copy is deleted regardless.
  }
}

/**
 * Completes the flow: exchanges the code (with the PKCE verifier), checks the
 * Google account against the domain allow-list, and stores the tokens
 * encrypted. A grant that fails the allow-list is revoked immediately.
 */
export async function exchangeCodeForTokens(
  code: string,
  codeVerifier: string,
  userId: string,
): Promise<{ googleEmail: string }> {
  const config = getGoogleConfig();
  if (!config) throw new GoogleNotConfiguredError();

  const tokens = await postToken({
    code,
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: config.redirectUri,
  });

  const googleEmail = emailFromIdToken(tokens.id_token, config.clientId);
  if (!googleEmail || !isEmailAllowedForMeet(googleEmail)) {
    await revokeRaw(tokens.refresh_token ?? tokens.access_token);
    throw new GoogleMeetNotPermittedError();
  }

  const granted = new Set(tokens.scope.split(/\s+/));
  if (!granted.has("https://www.googleapis.com/auth/meetings.space.created")) {
    // Granular consent lets someone untick the Meet permission. Without it
    // nothing works, so do not store a grant that only looks connected.
    await revokeRaw(tokens.refresh_token ?? tokens.access_token);
    throw new GoogleTokenError(400, "meet_scope_not_granted");
  }

  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);
  const existing = await db.googleAccount.findUnique({
    where: { userId },
    select: { refreshToken: true },
  });
  // Google normally re-issues a refresh token because of prompt=consent. Keep
  // the previous one only if it is itself an encrypted (current-format) value.
  const refreshToken = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : isEncryptedToken(existing?.refreshToken)
      ? existing!.refreshToken
      : null;

  const data = {
    googleEmail,
    accessToken: encryptToken(tokens.access_token),
    refreshToken,
    scope: tokens.scope,
    expiresAt,
  };

  await db.googleAccount.upsert({
    where: { userId },
    update: data,
    create: { userId, ...data },
  });

  return { googleEmail };
}

/** Marks a grant unusable without deleting it, so Settings can say "reconnect". */
async function markReconnectRequired(userId: string): Promise<void> {
  await db.googleAccount.updateMany({
    where: { userId },
    data: { accessToken: "", refreshToken: null, expiresAt: new Date(0) },
  });
}

/**
 * Returns a usable access token, refreshing it when it is within a minute of
 * expiry.
 *
 * Throws `GoogleNotConnectedError` when nothing is stored, and
 * `GoogleReconnectRequiredError` when the stored grant is legacy (plaintext,
 * from the old shared client), expired without a refresh token, or revoked.
 */
export async function getAccessToken(userId: string): Promise<string> {
  const account = await db.googleAccount.findUnique({
    where: { userId },
    select: { accessToken: true, refreshToken: true, expiresAt: true },
  });
  if (!account) throw new GoogleNotConnectedError();

  const access = decryptToken(account.accessToken);
  if (access && account.expiresAt.getTime() - 60_000 > Date.now()) return access;

  const refresh = decryptToken(account.refreshToken);
  if (!refresh) throw new GoogleReconnectRequiredError();

  let tokens: TokenResponse;
  try {
    tokens = await postToken({ refresh_token: refresh, grant_type: "refresh_token" });
  } catch (error) {
    // invalid_grant: revoked, expired (7-day testing-mode limit), password
    // change, or a token issued to a different client. unauthorized_client:
    // the Meet client was swapped. Either way only a fresh consent helps.
    if (
      error instanceof GoogleTokenError &&
      (error.code === "invalid_grant" || error.code === "unauthorized_client")
    ) {
      await markReconnectRequired(userId);
      throw new GoogleReconnectRequiredError();
    }
    throw error;
  }

  await db.googleAccount.update({
    where: { userId },
    data: {
      accessToken: encryptToken(tokens.access_token),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      ...(tokens.refresh_token ? { refreshToken: encryptToken(tokens.refresh_token) } : {}),
    },
  });

  return tokens.access_token;
}

// ---------------------------------------------------------------------------
// Status and disconnect
// ---------------------------------------------------------------------------

export type MeetConnection = {
  googleEmail: string;
  scope: string;
  /** `reconnect`: a row exists but can no longer be used. */
  status: "connected" | "reconnect";
};

/** Connection state for UI. Never includes a token. */
export async function getMeetConnection(userId: string): Promise<MeetConnection | null> {
  const row = await db.googleAccount.findUnique({
    where: { userId },
    select: {
      googleEmail: true,
      scope: true,
      accessToken: true,
      refreshToken: true,
      expiresAt: true,
    },
  });
  if (!row) return null;

  const hasRefresh = isEncryptedToken(row.refreshToken);
  const hasLiveAccess =
    isEncryptedToken(row.accessToken) && row.expiresAt.getTime() > Date.now();
  const usable =
    (hasRefresh || hasLiveAccess) &&
    row.scope.includes("meetings.space.created") &&
    isEmailAllowedForMeet(row.googleEmail);

  return {
    googleEmail: row.googleEmail,
    scope: row.scope,
    status: usable ? "connected" : "reconnect",
  };
}

/**
 * Backwards-compatible shape for the shell and dashboard, which only need to
 * know "is it usable, and as whom". A grant that needs reconnecting is
 * reported as not connected.
 */
export async function getConnectedAccount(userId: string) {
  const connection = await getMeetConnection(userId);
  if (connection?.status !== "connected") return null;
  return { googleEmail: connection.googleEmail, scope: connection.scope };
}

/** Revokes the grant at Google (best effort), then deletes the local copy. */
export async function disconnectGoogle(userId: string): Promise<void> {
  const row = await db.googleAccount.findUnique({
    where: { userId },
    select: { accessToken: true, refreshToken: true },
  });
  if (row) {
    // Revoking the refresh token revokes the whole grant. Legacy plaintext
    // rows are not sent: they belong to the old client.
    const token = decryptToken(row.refreshToken) ?? decryptToken(row.accessToken);
    if (token) await revokeRaw(token);
  }
  await db.googleAccount.deleteMany({ where: { userId } });
}
