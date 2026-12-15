/**
 * Meetup MCP server — lets Claude read and run the workspace.
 *
 * One definition, two transports: `mcp/server.mts` serves it over stdio for
 * Claude Code and Claude Desktop on this machine, and `/api/mcp/[token]`
 * serves it over HTTP from the deployed app for Claude on the phone (a
 * claude.ai custom connector). Each area of the app registers its own tools;
 * what they share lives in `context.ts`.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ProcessError } from "@/backend/process/access";
import { t } from "./context";
import { registerFlowchartTools } from "./tools/flowcharts";
import { registerLibraryTools } from "./tools/library";
import { registerMeetingTools } from "./tools/meetings";
import { registerProcessTools } from "./tools/processes";
import { registerTaskTools } from "./tools/tasks";
import { registerWorkspaceTools } from "./tools/workspace";

export type McpServerOptions = {
  /**
   * Whether a tool may read a file from this machine's disk by path. True for
   * the stdio server, which runs on the user's own computer beside the
   * screenshot they just took. Never for the deployed HTTP route: there a
   * path would name a file on the server.
   */
  localFiles?: boolean;
};

/**
 * The process rules answer with a translation key, not a sentence, because
 * the app puts them into the language of the request. Claude is answered in
 * English, here, once, for every tool — so no handler has to remember to.
 */
function explainProcessErrors(server: McpServer) {
  const register = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  server.registerTool = ((name: unknown, config: unknown, handler: (...args: unknown[]) => unknown) =>
    register(name, config, async (...args: unknown[]) => {
      try {
        return await handler(...args);
      } catch (error) {
        if (error instanceof ProcessError) throw new Error(t(error.key, error.vars));
        throw error;
      }
    })) as typeof server.registerTool;
}

/** A fresh server per connection: stdio has one, and stateless HTTP makes one per request. */
export function buildMcpServer(options: McpServerOptions = {}) {
  const server = new McpServer({ name: "meetup", version: "1.0.0" });
  explainProcessErrors(server);
  registerWorkspaceTools(server);
  registerTaskTools(server);
  registerProcessTools(server, options);
  registerLibraryTools(server);
  registerFlowchartTools(server);
  registerMeetingTools(server);
  return server;
}
