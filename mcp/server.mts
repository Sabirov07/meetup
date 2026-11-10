/**
 * Meetup MCP server — lets Claude read and analyse the workspace's tasks.
 *
 * Runs over stdio against the same Postgres database as the app, so what
 * Claude sees is exactly what is on the board. Ranking and recommendations
 * reuse the app's own pure domain functions (`shared/domain`), so "what to do
 * next" here agrees with the Smart sort in the UI.
 *
 * The data layer in `backend/data` is not reused: it is marked `server-only`
 * and leans on the Next.js session, neither of which exists in a stdio
 * process. The select below mirrors `taskSelect` in `backend/data/tasks.ts`.
 *
 * Writes (status/priority/owner/deadline changes and comments) are made as the
 * member named by MEETUP_MEMBER_EMAIL and land in the activity feed exactly as
 * an edit in the app would. Without that variable the server is read-only.
 */

import { config as loadEnv } from "dotenv";
import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { PrismaClient, type ActivityType } from "../src/generated/prisma/client";
import { getDictionary, translate } from "../src/shared/i18n";
import {
  daysUntil,
  isOverdue,
  smartExplanation,
  smartScore,
  sortTasks,
  unmetDependencies,
} from "../src/shared/domain/priority";
import { buildRecommendations } from "../src/shared/domain/recommendations";
import { TASK_PRIORITIES, type TaskView } from "../src/shared/domain/types";

loadEnv({ path: fileURLToPath(new URL("../.env.local", import.meta.url)), quiet: true });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set in .env.local");

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const dictionary = getDictionary("en");
const t = (key: Parameters<typeof translate>[2], vars?: Parameters<typeof translate>[3]) =>
  translate(dictionary, "en", key, vars);

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_DAYS = 7;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const memberSelect = {
  id: true,
  role: true,
  jobTitle: true,
  user: { select: { id: true, name: true, email: true, accentToken: true } },
} as const;

const taskSelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  category: true,
  labels: true,
  dueDate: true,
  estimateMinutes: true,
  aiSuggestedPriority: true,
  aiPriorityRationale: true,
  isAiGenerated: true,
  confirmedByHuman: true,
  needsReview: true,
  sourceExcerpt: true,
  manualOrder: true,
  createdAt: true,
  updatedAt: true,
  completedAt: true,
  space: { select: { id: true, name: true, colorToken: true } },
  owner: { select: memberSelect },
  assignees: { select: { member: { select: memberSelect } }, orderBy: { createdAt: "asc" } },
  creator: { select: memberSelect },
  sourceMeeting: { select: { id: true, title: true } },
  dependencies: { select: { dependsOnTask: { select: { id: true, title: true, status: true } } } },
  dependents: { select: { task: { select: { id: true, title: true, status: true } } } },
  subtasks: {
    select: { id: true, title: true, done: true, position: true, assignee: { select: memberSelect } },
    orderBy: { position: "asc" },
  },
  _count: { select: { comments: true } },
} as const;

type MemberRow = {
  id: string;
  role: "ADMINISTRATOR" | "MEMBER";
  jobTitle: string | null;
  user: { id: string; name: string; email: string; accentToken: string };
};

function member(row: MemberRow) {
  return {
    id: row.id,
    userId: row.user.id,
    name: row.user.name,
    email: row.user.email,
    initials: row.user.name.slice(0, 2).toUpperCase(),
    role: row.role,
    jobTitle: row.jobTitle,
    accentToken: row.user.accentToken,
  };
}

async function loadTasks(workspaceId: string, where: Record<string, unknown> = {}): Promise<TaskView[]> {
  const rows = await db.task.findMany({
    where: { workspaceId, ...where },
    select: taskSelect,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({
    ...row,
    owner: row.owner ? member(row.owner) : null,
    assignees: row.assignees.map((a) => member(a.member)).filter((m) => m.id !== row.owner?.id),
    creator: row.creator ? member(row.creator) : null,
    dueDate: row.dueDate?.toISOString() ?? null,
    dependencies: row.dependencies.map((d) => d.dependsOnTask),
    dependents: row.dependents.map((d) => d.task),
    subtasks: row.subtasks.map((s) => ({ ...s, assignee: s.assignee ? member(s.assignee) : null })),
    commentCount: row._count.comments,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  }));
}

/** Resolves a workspace by id or (case-insensitive) name; the only one if omitted. */
async function resolveWorkspace(ref?: string) {
  const fallback = ref ?? process.env.MEETUP_WORKSPACE;
  const all = await db.workspace.findMany({ select: { id: true, name: true }, orderBy: { createdAt: "asc" } });
  if (!fallback) {
    if (all.length === 1) return all[0];
    throw new Error(
      `Several workspaces exist — pass "workspace" (one of: ${all.map((w) => w.name).join(", ")}).`,
    );
  }
  const hit = all.find((w) => w.id === fallback || w.name.toLowerCase() === fallback.toLowerCase());
  if (!hit) throw new Error(`No workspace "${fallback}". Known: ${all.map((w) => w.name).join(", ")}.`);
  return hit;
}

/** Resolves a member by id, email or name fragment within a workspace. */
async function resolveMember(workspaceId: string, ref: string) {
  const members = await db.workspaceMember.findMany({ where: { workspaceId }, select: memberSelect });
  const q = ref.toLowerCase();
  const hit =
    members.find((m) => m.id === ref || m.user.email.toLowerCase() === q) ??
    members.find((m) => m.user.name.toLowerCase().includes(q));
  if (!hit) throw new Error(`No member "${ref}". Known: ${members.map((m) => m.user.name).join(", ")}.`);
  return hit;
}

async function statusNames(workspaceId: string): Promise<Map<string, string>> {
  const defs = await db.taskStatusDefinition.findMany({ where: { workspaceId }, select: { key: true, label: true } });
  const names = new Map(defs.map((d) => [d.key, d.label || d.key]));
  for (const key of ["TODO", "IN_PROGRESS", "BLOCKED", "COMPLETED"]) if (!names.has(key)) names.set(key, key);
  return names;
}

/** The compact shape Claude reasons over: enough to rank, not the whole document. */
function brief(task: TaskView, now: Date, statuses: Map<string, string>) {
  const days = daysUntil(task.dueDate, now);
  return {
    id: task.id,
    title: task.title,
    status: statuses.get(task.status) ?? task.status,
    priority: task.priority,
    owner: task.owner?.name ?? null,
    alsoOn: task.assignees.map((a) => a.name),
    section: task.space?.name ?? null,
    due: task.dueDate?.slice(0, 10) ?? null,
    daysUntilDue: days,
    overdue: isOverdue(task, now),
    waitingOn: unmetDependencies(task).map((d) => d.title),
    blocks: task.dependents.filter((d) => d.status !== "COMPLETED").map((d) => d.title),
    steps: task.subtasks.length ? `${task.subtasks.filter((s) => s.done).length}/${task.subtasks.length}` : null,
    lastTouchedDaysAgo: Math.floor((now.getTime() - new Date(task.updatedAt).getTime()) / DAY_MS),
    smartScore: smartScore(task, now).score,
    why: task.status === "COMPLETED" ? null : smartExplanation(task, now, t),
  };
}

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

/** One server per connection: stdio has one, and stateless HTTP makes one per request. */
function buildServer() {
  const server = new McpServer({ name: "meetup", version: "1.0.0" });
  const workspaceArg = z
    .string()
    .optional()
    .describe("Workspace id or name. Optional when there is only one, or MEETUP_WORKSPACE is set.");

  server.registerTool(
    "list_workspaces",
    { description: "List workspaces with their members and sections." },
    async () => {
      const rows = await db.workspace.findMany({
        select: {
          id: true,
          name: true,
          members: { select: { id: true, jobTitle: true, user: { select: { name: true, email: true } } } },
          spaces: { select: { name: true }, orderBy: { position: "asc" } },
          _count: { select: { tasks: true } },
        },
      });
      return json(
        rows.map((w) => ({
          id: w.id,
          name: w.name,
          taskCount: w._count.tasks,
          sections: w.spaces.map((s) => s.name),
          members: w.members.map((m) => ({ id: m.id, name: m.user.name, email: m.user.email, jobTitle: m.jobTitle })),
        })),
      );
    },
  );

  server.registerTool(
    "list_tasks",
    {
      description:
        "List tasks ranked by the app's Smart priority (most important first), with a one-line reason for each rank. Completed tasks are excluded unless asked for.",
      inputSchema: {
        workspace: workspaceArg,
        owner: z.string().optional().describe("Member name, email or id. Includes tasks they are co-assigned to."),
        status: z.string().optional().describe("Status key or label, e.g. TODO, IN_PROGRESS, BLOCKED, COMPLETED."),
        section: z.string().optional().describe("Section (space) name."),
        search: z.string().optional().describe("Text to find in the title or document body."),
        includeCompleted: z.boolean().optional(),
        limit: z.number().int().positive().max(200).optional().describe("Default 50."),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const statuses = await statusNames(ws.id);
      const now = new Date();
      let tasks = await loadTasks(
        ws.id,
        args.search
          ? {
              OR: [
                { title: { contains: args.search, mode: "insensitive" } },
                { description: { contains: args.search, mode: "insensitive" } },
              ],
            }
          : {},
      );

      if (args.owner) {
        const m = await resolveMember(ws.id, args.owner);
        tasks = tasks.filter((x) => x.owner?.id === m.id || x.assignees.some((a) => a.id === m.id));
      }
      if (args.status) {
        const q = args.status.toLowerCase();
        tasks = tasks.filter((x) => x.status.toLowerCase() === q || statuses.get(x.status)?.toLowerCase() === q);
      } else if (!args.includeCompleted) {
        tasks = tasks.filter((x) => x.status !== "COMPLETED");
      }
      if (args.section) {
        const q = args.section.toLowerCase();
        tasks = tasks.filter((x) => (x.space?.name.toLowerCase() ?? "no section") === q);
      }

      const ranked = sortTasks(tasks, "SMART", now);
      return json({
        workspace: ws.name,
        total: ranked.length,
        tasks: ranked.slice(0, args.limit ?? 50).map((x) => brief(x, now, statuses)),
      });
    },
  );

  server.registerTool(
    "get_task",
    {
      description: "Everything about one task: its document, steps, dependencies, discussion and recent history.",
      inputSchema: { taskId: z.string() },
    },
    async ({ taskId }) => {
      const row = await db.task.findUnique({ where: { id: taskId }, select: { workspaceId: true } });
      if (!row) throw new Error(`No task ${taskId}.`);
      const [task] = await loadTasks(row.workspaceId, { id: taskId });
      const statuses = await statusNames(row.workspaceId);
      const [comments, activity] = await Promise.all([
        db.taskComment.findMany({
          where: { taskId },
          select: { body: true, kind: true, createdAt: true, author: { select: { user: { select: { name: true } } } } },
          orderBy: { createdAt: "asc" },
        }),
        db.activityEvent.findMany({
          where: { taskId },
          select: { summary: true, createdAt: true, actor: { select: { user: { select: { name: true } } } } },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
      ]);
      const now = new Date();
      return json({
        ...brief(task, now, statuses),
        category: task.category,
        labels: task.labels,
        estimateMinutes: task.estimateMinutes,
        createdBy: task.creator?.name ?? null,
        createdAt: task.createdAt,
        fromMeeting: task.sourceMeeting?.title ?? null,
        document: task.description,
        steps: task.subtasks.map((s) => ({ title: s.title, done: s.done, assignee: s.assignee?.name ?? null })),
        discussion: comments.map((c) => ({
          by: c.kind === "AI_ANSWER" ? "assistant" : (c.author?.user.name ?? "someone"),
          at: c.createdAt.toISOString(),
          body: c.body,
        })),
        history: activity.map((a) => `${a.createdAt.toISOString().slice(0, 16)} ${a.actor?.user.name ?? "someone"} ${a.summary}`),
      });
    },
  );

  server.registerTool(
    "analyze_workspace",
    {
      description:
        "Health check of a workspace: counts by status/priority/person, what is overdue, blocked, due soon or stale, the app's recommendations, and the top tasks to work on. Start here when asked to analyse tasks.",
      inputSchema: { workspace: workspaceArg },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const statuses = await statusNames(ws.id);
      const now = new Date();
      const all = await loadTasks(ws.id);
      const open = all.filter((x) => x.status !== "COMPLETED");
      const b = (x: TaskView) => brief(x, now, statuses);
      const countBy = (items: TaskView[], key: (x: TaskView) => string) =>
        items.reduce<Record<string, number>>((acc, x) => ((acc[key(x)] = (acc[key(x)] ?? 0) + 1), acc), {});

      const weekAgo = now.getTime() - 7 * DAY_MS;
      const people = countBy(open, (x) => x.owner?.name ?? "Unassigned");
      const workload = Object.entries(people)
        .map(([name, openCount]) => ({
          name,
          open: openCount,
          overdue: open.filter((x) => (x.owner?.name ?? "Unassigned") === name && isOverdue(x, now)).length,
          urgentOrHigh: open.filter(
            (x) => (x.owner?.name ?? "Unassigned") === name && (x.priority === "URGENT" || x.priority === "HIGH"),
          ).length,
        }))
        .sort((a, z) => z.open - a.open);

      const firstMember = await db.workspaceMember.findFirst({ where: { workspaceId: ws.id }, select: { id: true } });
      const recommendations = buildRecommendations(all, now, { currentMemberId: firstMember?.id ?? "", t });

      return json({
        workspace: ws.name,
        asOf: now.toISOString().slice(0, 10),
        totals: {
          all: all.length,
          open: open.length,
          completedLast7Days: all.filter((x) => x.completedAt && new Date(x.completedAt).getTime() >= weekAgo).length,
          createdLast7Days: all.filter((x) => new Date(x.createdAt).getTime() >= weekAgo).length,
        },
        openByStatus: countBy(open, (x) => statuses.get(x.status) ?? x.status),
        openByPriority: countBy(open, (x) => x.priority),
        openBySection: countBy(open, (x) => x.space?.name ?? "No section"),
        workload,
        overdue: open.filter((x) => isOverdue(x, now)).map(b),
        dueInNext7Days: open
          .filter((x) => {
            const d = daysUntil(x.dueDate, now);
            return d !== null && d >= 0 && d <= 7;
          })
          .map(b),
        blocked: open.filter((x) => x.status === "BLOCKED" || unmetDependencies(x).length > 0).map(b),
        unassigned: open.filter((x) => !x.owner).map(b),
        noDeadline: open.filter((x) => !x.dueDate).length,
        stale: open
          .filter((x) => now.getTime() - new Date(x.updatedAt).getTime() > STALE_DAYS * DAY_MS)
          .map(b),
        needsReview: open.filter((x) => x.needsReview).map(b),
        recommendations: recommendations.map((r) => ({ kind: r.kind, title: r.title, detail: r.body })),
        topTen: sortTasks(open, "SMART", now).slice(0, 10).map(b),
      });
    },
  );

  server.registerTool(
    "what_should_i_do_next",
    {
      description:
        "The ranked to-do list for one person: their open tasks (owned or co-assigned) in Smart order, with what is actionable now separated from what is waiting on something.",
      inputSchema: {
        person: z.string().optional().describe("Member name, email or id. Defaults to MEETUP_MEMBER_EMAIL."),
        workspace: workspaceArg,
        limit: z.number().int().positive().max(50).optional().describe("Default 10."),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const who = args.person ?? process.env.MEETUP_MEMBER_EMAIL;
      if (!who) throw new Error('Pass "person", or set MEETUP_MEMBER_EMAIL.');
      const m = await resolveMember(ws.id, who);
      const statuses = await statusNames(ws.id);
      const now = new Date();
      const mine = (await loadTasks(ws.id, { NOT: { status: "COMPLETED" } })).filter(
        (x) => x.owner?.id === m.id || x.assignees.some((a) => a.id === m.id),
      );
      const ranked = sortTasks(mine, "SMART", now);
      const waiting = (x: TaskView) => x.status === "BLOCKED" || unmetDependencies(x).length > 0;
      const limit = args.limit ?? 10;
      return json({
        person: m.user.name,
        openTasks: mine.length,
        doNow: ranked.filter((x) => !waiting(x)).slice(0, limit).map((x) => brief(x, now, statuses)),
        waitingOnSomething: ranked.filter(waiting).slice(0, limit).map((x) => brief(x, now, statuses)),
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Writes — only with MEETUP_MEMBER_EMAIL, and always into the activity feed
  // ---------------------------------------------------------------------------

  async function actorFor(workspaceId: string) {
    const email = process.env.MEETUP_MEMBER_EMAIL;
    if (!email) throw new Error("Read-only: set MEETUP_MEMBER_EMAIL in the MCP config to allow changes.");
    return resolveMember(workspaceId, email);
  }

  server.registerTool(
    "update_task",
    {
      description:
        "Change a task's status, priority, owner or deadline. Recorded in the activity feed as the configured member. Confirm with the user before calling.",
      inputSchema: {
        taskId: z.string(),
        status: z.string().optional().describe("Status key or label."),
        priority: z.enum(TASK_PRIORITIES).optional(),
        owner: z.string().optional().describe('Member name, email or id; "none" to unassign.'),
        dueDate: z.string().optional().describe('yyyy-MM-dd, or "none" to clear.'),
      },
    },
    async (args) => {
      const before = await db.task.findUnique({
        where: { id: args.taskId },
        select: { workspaceId: true, title: true, status: true, priority: true, ownerMemberId: true, dueDate: true },
      });
      if (!before) throw new Error(`No task ${args.taskId}.`);
      const actor = await actorFor(before.workspaceId);
      const statuses = await statusNames(before.workspaceId);
      const data: Record<string, unknown> = { confirmedByHuman: true, needsReview: false };
      const entries: { type: ActivityType; summary: string; metadata?: Record<string, unknown> }[] = [];

      if (args.status) {
        const q = args.status.toLowerCase();
        const key = [...statuses].find(([k, label]) => k.toLowerCase() === q || label.toLowerCase() === q)?.[0];
        if (!key) throw new Error(`No status "${args.status}". Known: ${[...statuses.values()].join(", ")}.`);
        if (key !== before.status) {
          data.status = key;
          data.completedAt = key === "COMPLETED" ? new Date() : null;
          entries.push(
            key === "COMPLETED"
              ? { type: "TASK_COMPLETED", summary: `completed “${before.title}”` }
              : before.status === "COMPLETED"
                ? { type: "TASK_REOPENED", summary: `reopened “${before.title}” as ${statuses.get(key)}` }
                : {
                    type: "TASK_STATUS_CHANGED",
                    summary: `moved “${before.title}” to ${statuses.get(key)}`,
                    metadata: { field: "status", from: before.status, to: key },
                  },
          );
        }
      }
      if (args.priority && args.priority !== before.priority) {
        data.priority = args.priority;
        entries.push({
          type: "TASK_PRIORITY_CHANGED",
          summary: `set “${before.title}” to ${args.priority.toLowerCase()} priority`,
          metadata: { field: "priority", from: before.priority, to: args.priority },
        });
      }
      if (args.owner) {
        const next = args.owner === "none" ? null : await resolveMember(before.workspaceId, args.owner);
        if ((next?.id ?? null) !== before.ownerMemberId) {
          data.ownerMemberId = next?.id ?? null;
          // The owner is never also a co-assignee.
          if (next) await db.taskAssignee.deleteMany({ where: { taskId: args.taskId, memberId: next.id } });
          entries.push({
            type: "TASK_OWNER_CHANGED",
            summary: next ? `reassigned “${before.title}” to ${next.user.name}` : `unassigned “${before.title}”`,
            metadata: { field: "owner", from: before.ownerMemberId, to: next?.id ?? null },
          });
        }
      }
      if (args.dueDate) {
        let next: Date | null = null;
        if (args.dueDate !== "none") {
          const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(args.dueDate.trim());
          if (!match) throw new Error("dueDate must be yyyy-MM-dd.");
          // Noon UTC, as the app stores it, so the calendar date holds in every timezone.
          next = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
        }
        if ((before.dueDate?.getTime() ?? null) !== (next?.getTime() ?? null)) {
          data.dueDate = next;
          entries.push({
            type: "TASK_DUE_DATE_CHANGED",
            summary: next
              ? `moved “${before.title}” to ${next.toISOString().slice(0, 10)}`
              : `removed the deadline on “${before.title}”`,
            metadata: { field: "dueDate", to: next?.toISOString() ?? null },
          });
        }
      }

      if (entries.length === 0) return json({ changed: false, message: "Nothing to change." });
      await db.task.update({ where: { id: args.taskId }, data });
      await db.activityEvent.createMany({
        data: entries.map((e) => ({
          workspaceId: before.workspaceId,
          actorMemberId: actor.id,
          taskId: args.taskId,
          type: e.type,
          summary: e.summary,
          metadata: (e.metadata ?? undefined) as never,
        })),
      });
      return json({ changed: true, as: actor.user.name, did: entries.map((e) => e.summary) });
    },
  );

  server.registerTool(
    "add_comment",
    {
      description: "Post a message in a task's discussion as the configured member. Confirm the wording with the user first.",
      inputSchema: { taskId: z.string(), body: z.string().min(1) },
    },
    async ({ taskId, body }) => {
      const task = await db.task.findUnique({ where: { id: taskId }, select: { workspaceId: true, title: true } });
      if (!task) throw new Error(`No task ${taskId}.`);
      const actor = await actorFor(task.workspaceId);
      const comment = await db.taskComment.create({
        data: { taskId, authorMemberId: actor.id, body },
        select: { id: true },
      });
      await db.activityEvent.create({
        data: {
          workspaceId: task.workspaceId,
          actorMemberId: actor.id,
          taskId,
          type: "TASK_COMMENTED",
          summary: `commented on “${task.title}”`,
        },
      });
      return json({ posted: true, commentId: comment.id, as: actor.user.name });
    },
  );

  return server;
}


// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------
//
// Locally Claude starts this over stdio. Claude on a phone can only reach a
// remote connector, so `--http` serves the same tools as Streamable HTTP. The
// connector URL carries MCP_TOKEN as its last path segment: claude.ai custom
// connectors cannot send a header, and an unguessable path is what stands
// between the internet and every task in the database.

if (process.argv.includes("--http")) {
  const token = process.env.MCP_TOKEN;
  if (!token || token.length < 32) {
    throw new Error("Set MCP_TOKEN to a long random string (openssl rand -hex 32) before serving over HTTP.");
  }
  const expected = Buffer.from(`/mcp/${token}`);
  const port = Number(process.env.PORT ?? 8787);

  createServer(async (req, res) => {
    const path = Buffer.from((req.url ?? "").split("?")[0]);
    if (path.length !== expected.length || !timingSafeEqual(path, expected)) {
      res.writeHead(404).end();
      return;
    }
    try {
      // Stateless: no session to keep, so any instance can answer any request.
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      const server = buildServer();
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      console.error("[mcp]", error);
      if (!res.headersSent) res.writeHead(500).end();
    }
  }).listen(port, () => console.error(`Meetup MCP listening on :${port}/mcp/<MCP_TOKEN>`));
} else {
  await buildServer().connect(new StdioServerTransport());
}
