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
| `update_task` | Change status, priority, owner or deadline. Logged in the activity feed. |
| `add_comment` | Post in a task's discussion. |

## Environment

- `MEETUP_MEMBER_EMAIL` — who you are. Defaults `what_should_i_do_next` to you
  and switches on the two write tools, which act as this member. Leave it out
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
