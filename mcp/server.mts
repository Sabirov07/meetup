/**
 * Meetup MCP server over stdio — for Claude Code and Claude Desktop on this
 * machine. The tools live in `src/backend/mcp/server.ts`; the deployed app
 * serves the same ones at `/api/mcp/[token]` for Claude on the phone.
 */

import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

loadEnv({ path: fileURLToPath(new URL("../.env.local", import.meta.url)), quiet: true });

// Imported after the env is loaded: the database client reads DATABASE_URL
// the moment its module is evaluated.
const { buildMcpServer } = await import("../src/backend/mcp/server");

// This process runs on the user's own machine, so a screenshot can be named by its path.
await buildMcpServer({ localFiles: true }).connect(new StdioServerTransport());
