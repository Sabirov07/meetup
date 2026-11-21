import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/backend/auth/guards";
import { appUrlFor } from "@/backend/app-url";
import { isEmailAllowedForMeet } from "@/backend/google/config";
import {
  GOOGLE_MEET_FLOW_COOKIE,
  flowCookieOptions,
  serialiseFlow,
} from "@/backend/google/flow-cookie";
import {
  GoogleNotConfiguredError,
  buildAuthUrl,
  createPendingAuthorization,
} from "@/backend/google/oauth";

/**
 * Starts the Google Meet consent flow (dedicated Meet OAuth client).
 *
 * Signed-in members only, optionally limited by GOOGLE_MEET_ALLOWED_DOMAINS.
 * `state` (CSRF) and the PKCE verifier are kept in a short-lived httpOnly
 * cookie and checked on the way back. "Continue with Google" is untouched: it
 * has its own routes under /api/auth/google.
 */
export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.redirect(appUrlFor("/login"));
  }

  if (!isEmailAllowedForMeet(session.member.email)) {
    return NextResponse.redirect(appUrlFor("/settings?google=not-permitted"));
  }

  try {
    const pending = createPendingAuthorization(session.userId);
    const authUrl = buildAuthUrl(pending, session.member.email);

    const store = await cookies();
    store.set(GOOGLE_MEET_FLOW_COOKIE, serialiseFlow(pending), flowCookieOptions);

    return NextResponse.redirect(authUrl);
  } catch (error) {
    const reason = error instanceof GoogleNotConfiguredError ? "not-configured" : "unknown";
    return NextResponse.redirect(appUrlFor(`/settings?google=${reason}`));
  }
}
