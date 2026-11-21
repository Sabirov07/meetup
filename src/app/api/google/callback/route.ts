import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionContext } from "@/backend/auth/guards";
import { appUrl } from "@/backend/app-url";
import { isEmailAllowedForMeet } from "@/backend/google/config";
import {
  GOOGLE_MEET_FLOW_COOKIE,
  flowCookieOptions,
  parseFlow,
  sameState,
} from "@/backend/google/flow-cookie";
import {
  GoogleMeetNotPermittedError,
  GoogleNotConfiguredError,
  exchangeCodeForTokens,
} from "@/backend/google/oauth";

function settingsUrl(request: NextRequest, status: string): URL {
  const base = appUrl(request.nextUrl.origin);
  return new URL(`/settings?google=${status}`, base);
}

/**
 * Completes the Google Meet consent flow.
 *
 * Register this exact URL on the Meet OAuth client:
 *   https://meetup24.vercel.app/api/google/callback
 *
 * Tokens are written encrypted to `google_accounts` server-side and never pass
 * through a query string, a client component, a log, or this response.
 */
export async function GET(request: NextRequest) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.redirect(new URL("/login", appUrl(request.nextUrl.origin)));
  }

  const store = await cookies();
  const pending = parseFlow(store.get(GOOGLE_MEET_FLOW_COOKIE)?.value);
  store.set(GOOGLE_MEET_FLOW_COOKIE, "", { ...flowCookieOptions, maxAge: 0 });

  const params = request.nextUrl.searchParams;
  if (params.get("error")) {
    // The person declined consent, or Google refused the request.
    return NextResponse.redirect(settingsUrl(request, "denied"));
  }

  const code = params.get("code");
  const state = params.get("state");
  if (
    !code ||
    !state ||
    !pending ||
    !sameState(state, pending.state) ||
    // The flow must finish as the same Meetup user who started it.
    pending.userId !== session.userId
  ) {
    return NextResponse.redirect(settingsUrl(request, "state-mismatch"));
  }

  if (!isEmailAllowedForMeet(session.member.email)) {
    return NextResponse.redirect(settingsUrl(request, "not-permitted"));
  }

  try {
    await exchangeCodeForTokens(code, pending.codeVerifier, session.userId);
    return NextResponse.redirect(settingsUrl(request, "connected"));
  } catch (error) {
    if (error instanceof GoogleMeetNotPermittedError) {
      return NextResponse.redirect(settingsUrl(request, "not-permitted"));
    }
    if (error instanceof GoogleNotConfiguredError) {
      return NextResponse.redirect(settingsUrl(request, "not-configured"));
    }
    // Sanitised message only (status + Google error code) — never the code, a
    // token, or Google's response body.
    console.warn("[google-meet] token exchange failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.redirect(settingsUrl(request, "exchange-failed"));
  }
}
