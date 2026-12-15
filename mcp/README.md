# Meetup MCP server

Gives Claude direct access to the workspace's tasks so it can analyse them and
tell you what to work on. It talks to the same Postgres database as the app
(`DATABASE_URL` from `.env.local`) and ranks work with the app's own Smart
priority, so its answers agree with the board.

Everything the app does, Claude can do — 33 tools, one file per area under
`src/backend/mcp/tools/`:

| Area | Tools |
|---|---|
| Workspace | `list_workspaces` (members, sections, statuses, process reviewers), `manage_section`, `manage_status`, `set_process_reviewers` |
| Analysis | `analyze_workspace`, `what_should_i_do_next`, `list_tasks` |
| Tasks | `get_task`, `create_task`, `update_task`, `delete_task`, `link_tasks` (dependencies) |
| Steps | `add_steps`, `update_step` (tick, rename, reassign, delete; for a process also who performs it and which flow box it is) |
| Processes | `create_process` (task, goal, flowchart and linked steps in one call, in any section), `attach_step_screenshot` (mock or real, with a caption), `request_review` (tells the reviewer it is ready for the next sign-off) |
| Discussion | `add_comment` (with @mentions), `manage_comment` (edit, delete) |
| Library | `list_pages`, `get_page`, `create_page`, `update_page`, `delete_page` |
| Flowcharts | `list_flowcharts`, `get_flowchart`, `create_flowchart`, `edit_flowchart`, `delete_flowchart` |
| Meetings | `list_meetings`, `get_meeting`, `create_meeting`, `update_meeting` (incl. transcript), `delete_meeting` |

Flowcharts are drawn from boxes and arrows alone: the server lays them out
top to bottom, with a decision's branches side by side, so Claude never has
to think in pixels.

### Process tasks

Any task can be a process, in any section, in any of the workspace's own
statuses. Claude can draft a whole one and keep it up to date as the team
comments:

1. `create_process` — title, goal and steps (each with who performs it), plus
   the `section` it belongs in. It draws the flow left to right, ties each
   step to its box and switches the process blocks on. To turn a task that
   already exists into a process, `update_task` with `process: true`.
2. `attach_step_screenshot` — mock screens before the build, real ones after.
   Over stdio the image is a `path` on this machine; over the HTTP connector
   it is `imageBase64`. The type is read from the bytes, never from a name.
3. `request_review` — checks the task has what its next sign-off needs
   (flow → build → result), says what is missing if it does not, and
   otherwise records the request; with a `note` it also posts in the
   discussion, mentioning the reviewer.
4. `get_task` — returns the goal, the flow, every step with its screenshots,
   which sign-offs were given and by whom, and what the next one still needs.

**Sign-offs stay human.** There is no tool that gives one. The connector acts
as the configured member and is held to that member's role: it can change a
process only if they are its assignee or PM reviewer, and editing a flow
clears the sign-offs already given, exactly as in the app. A process's status
is set like any other task's — `update_task status`.

Left in the app on purpose: team membership and invites, creating a Google
Meet (needs your own Google sign-in), and analysing a transcript into
proposals (those exist to be reviewed by a person first).

## Environment

- `MEETUP_MEMBER_EMAIL` — who you are. Defaults `what_should_i_do_next` to you
  and switches on the write tools, which act as this member. Leave it out
  and the server is read-only.
- `MEETUP_WORKSPACE` — default workspace name or id, so you need not name it
  in every question.
- `MEETUP_APP_URL` — where the app is opened, e.g. `https://meetup24.vercel.app`.
  Every result that names a task, page, flowchart or meeting carries a `url`
  built from it, so Claude hands you a link that opens instead of guessing
  one. The deployed connector knows its own address and needs no setting;
  over stdio, without this variable a result carries a `path` instead.

After the tools change — a deploy that adds one — reconnect the connector or
start a new session. A client keeps the tool list it read when it connected,
so an agent still holding the old list cannot use a new tool, however the
question is phrased.

## Connect it

**Claude Code, inside this repo** — `.mcp.json` registers it read-only;
approve it on first launch. To allow writes, register it yourself instead:

```bash
claude mcp add meetup -s user -e MEETUP_MEMBER_EMAIL=you@example.com -e MEETUP_APP_URL=https://meetup24.vercel.app -- npx --prefix /path/to/MEETUP tsx /path/to/MEETUP/mcp/server.mts
```

**Claude Desktop** — add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "meetup": {
      "command": "/path/to/MEETUP/node_modules/.bin/tsx",
      "args": ["/path/to/MEETUP/mcp/server.mts"],
      "env": { "MEETUP_MEMBER_EMAIL": "you@example.com", "MEETUP_WORKSPACE": "Your workspace" }
    }
  }
}
```

Then ask things like *"analyse my workspace"*, *"what should I do next?"* or
*"what's blocking the backend section?"*.

## On your phone

Claude's mobile app cannot start a local process, but it can use a **custom
connector**: a public HTTPS URL. The deployed app serves the same tools at
`/api/mcp/<MCP_TOKEN>`, so nothing else needs hosting.

1. In Vercel → the project → **Settings → Environment Variables**, add
   `MCP_TOKEN` (generate with `openssl rand -hex 32`), plus optionally
   `MEETUP_MEMBER_EMAIL` and `MEETUP_WORKSPACE`. Redeploy.
2. On claude.ai → **Settings → Connectors → Add custom connector**, paste
   `https://meetup24.vercel.app/api/mcp/<MCP_TOKEN>`.
3. In the Claude app on your phone, enable *meetup* from a chat's tools menu.

Until `MCP_TOKEN` is set the route answers 404 to everything, as it does for a
wrong token.

Treat the full URL like a password: anyone holding it can read every task, and
can change them if `MEETUP_MEMBER_EMAIL` is set. To revoke it, change
`MCP_TOKEN` and redeploy.
