# Meetup MCP server

Gives Claude direct access to the workspace's tasks so it can analyse them and
tell you what to work on. It talks to the same Postgres database as the app
(`DATABASE_URL` from `.env.local`) and ranks work with the app's own Smart
priority, so its answers agree with the board.

| Tool | What it does |
|---|---|
| `list_workspaces` | Workspaces, their members and sections. |
| `analyze_workspace` | Health check: counts, workload per person, overdue / blocked / due soon / stale / unassigned, the app's recommendations, top ten. |
| `what_should_i_do_next` | One person's open tasks in Smart order, split into "do now" and "waiting on something". |
| `list_tasks` | Filter by owner, status, section or text; ranked, with a reason for each rank. |
| `get_task` | One task in full: document, steps, dependencies, discussion, history. |
| `create_task` | New task with document, owner, people on it, section, status, priority, deadline, labels and steps. |
| `update_task` | Change any of those fields; only what is passed changes. |
| `delete_task` | Delete a task for good. |
| `add_steps` | Append checklist steps. |
| `update_step` | Tick, rename, reassign or delete a step. |
| `add_comment` | Post in a task's discussion. |

## Environment

- `MEETUP_MEMBER_EMAIL` — who you are. Defaults `what_should_i_do_next` to you
  and switches on the write tools, which act as this member. Leave it out
  and the server is read-only.
- `MEETUP_WORKSPACE` — default workspace name or id, so you need not name it
  in every question.

## Connect it

**Claude Code, inside this repo** — `.mcp.json` registers it read-only;
approve it on first launch. To allow writes, register it yourself instead:

```bash
claude mcp add meetup -s user -e MEETUP_MEMBER_EMAIL=you@example.com -- npx --prefix /path/to/MEETUP tsx /path/to/MEETUP/mcp/server.mts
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
