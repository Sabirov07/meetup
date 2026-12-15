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
import { configureLinks, t } from "./context";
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
  /**
   * The origin the app can be opened on, for the links tools hand back. The
   * HTTP route knows it from the request; `MEETUP_APP_URL` overrides it and is
   * the only source for the stdio server.
   */
  baseUrl?: string;
};

/**
 * What a client is told about this server when it connects, before it has
 * called anything.
 *
 * Tool descriptions say what each tool does. This says how they fit together,
 * and it is where the two mistakes an agent actually made are headed off:
 * writing a process into a task's document because it did not know there was
 * a tool for it, and building a link to a task by hand because none came back.
 */
const INSTRUCTIONS = `Meetup holds a team's tasks, sections, knowledge library, flowcharts and meetings. Call list_workspaces first: it gives the workspace, member, section and status names the other tools accept. When several workspaces exist, pass "workspace".

Links: every result that names a task, page, flowchart or meeting carries its "url". Give the user that link. Never build one from an id or from a link seen elsewhere.

Process tasks: any task can be a process, in any section. It then holds a goal, a flow (a flowchart whose boxes open the steps), steps with screenshots, and a review. Its section and its status are ordinary ones and work as on every other task; nothing about a process is moved through special statuses.
- To draft one, use create_process: one call makes the task, its goal, its flowchart and the steps tied to the flowchart's boxes. Pass the section the work belongs in. Do not describe a process in a task's document, and do not leave its flowchart unattached.
- To turn an existing task into a process where it is: update_task with process: true, goal and flowchartId; then update_step with flowNodeId and actor for each step.
- attach_step_screenshot adds mock screens before the build and real ones after.
- The review is three sign-offs in order: flow (PM), build (PM), result (CEO). request_review tells the reviewer the task is ready for the next one, or says what it still needs. Sign-offs are given by people in the app. No tool gives one.
- Only the task's assignee and its PM reviewer may change a process's goal, flow, steps and screenshots; the tools act as the configured member and are held to that.

If create_process, attach_step_screenshot or request_review are not among your tools, your copy of this server's tool list is out of date: say so, and ask the user to reconnect the Meetup connector or start a new session.`;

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
  configureLinks(options.baseUrl);
  const server = new McpServer({ name: "meetup", version: "1.2.0" }, { instructions: INSTRUCTIONS });
  explainProcessErrors(server);
  registerWorkspaceTools(server);
  registerTaskTools(server);
  registerProcessTools(server, options);
  registerLibraryTools(server);
  registerFlowchartTools(server);
  registerMeetingTools(server);
  return server;
}
