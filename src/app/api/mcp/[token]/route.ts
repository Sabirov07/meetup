import { timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { appUrl } from "@/backend/app-url";
import { buildMcpServer } from "@/backend/mcp/server";

/**
 * The Meetup MCP tools over HTTP, for Claude on the phone.
 *
 * Claude's mobile app cannot start a local process, only reach a custom
 * connector added on claude.ai, and those cannot send an auth header. So the
 * secret travels as the last path segment — `/api/mcp/<MCP_TOKEN>` — and that
 * unguessable path is all that stands between the internet and every task in
 * the database. Any other token, or none configured, is a plain 404 so the
 * route does not even confirm it exists.
 *
 * Stateless and JSON-only: a serverless function keeps nothing between
 * requests, so each one gets a fresh server and a single JSON reply rather
 * than a session or a long-lived stream.
 */
async function handle(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const expected = process.env.MCP_TOKEN;
  if (!expected || expected.length < 32 || !sameSecret(token, expected)) {
    return new Response(null, { status: 404 });
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  // The app's configured address, or failing that the one this request came
  // in on — so the links the tools hand back are ones that open.
  const server = buildMcpServer({ baseUrl: appUrl(new URL(request.url).origin) });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    // The JSON reply is complete once handleRequest resolves.
    void server.close();
  }
}

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export { handle as GET, handle as POST, handle as DELETE };
