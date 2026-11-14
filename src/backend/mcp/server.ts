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
import { registerFlowchartTools } from "./tools/flowcharts";
import { registerLibraryTools } from "./tools/library";
import { registerMeetingTools } from "./tools/meetings";
import { registerTaskTools } from "./tools/tasks";
import { registerWorkspaceTools } from "./tools/workspace";

/** A fresh server per connection: stdio has one, and stateless HTTP makes one per request. */
export function buildMcpServer() {
  const server = new McpServer({ name: "meetup", version: "1.0.0" });
  registerWorkspaceTools(server);
  registerTaskTools(server);
  registerLibraryTools(server);
  registerFlowchartTools(server);
  registerMeetingTools(server);
  return server;
}
