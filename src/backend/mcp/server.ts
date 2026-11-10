/**
 * Meetup MCP tools — let Claude read and analyse the workspace's tasks.
 *
 * One definition, two transports: `mcp/server.mts` serves it over stdio for
 * Claude Code and Claude Desktop on this machine, and `/api/mcp/[token]`
 * serves it over HTTP from the deployed app for Claude on the phone (a
 * claude.ai custom connector). Ranking and recommendations reuse the app's
 * own pure domain functions (`shared/domain`), so "what to do next" agrees
 * with the Smart sort in the UI.
 *
 * The readers in `backend/data` are not reused: they are `server-only` and
 * lean on the Next.js session, and neither exists in a stdio process. The
 * select below mirrors `taskSelect` in `backend/data/tasks.ts`.
 *
 * Writes (status/priority/owner/deadline changes and comments) are made as the
 * member named by MEETUP_MEMBER_EMAIL and land in the activity feed exactly as
 * an edit in the app would. Without that variable the tools are read-only.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import type { ActivityType } from "@/generated/prisma/client";
import { getDictionary, translate } from "@/shared/i18n";
import {
  daysUntil,
  isOverdue,
  smartExplanation,
  smartScore,
  sortTasks,
  unmetDependencies,
} from "@/shared/domain/priority";
import { buildRecommendations } from "@/shared/domain/recommendations";
import { MAX_SUBTASKS_PER_TASK, SUBTASK_TITLE_MAX } from "@/shared/domain/subtasks";
import { TASK_CATEGORIES, TASK_PRIORITIES, type TaskView } from "@/shared/domain/types";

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

/** A status key from its key or label, as a person would type either. */
function resolveStatus(statuses: Map<string, string>, ref: string): string {
  const q = ref.toLowerCase();
  const key = [...statuses].find(([k, label]) => k.toLowerCase() === q || label.toLowerCase() === q)?.[0];
  if (!key) throw new Error(`No status "${ref}". Known: ${[...statuses.values()].join(", ")}.`);
  return key;
}

/** A section id from its name; null for "none" / "No section". */
async function resolveSection(workspaceId: string, ref: string): Promise<{ id: string; name: string } | null> {
  const q = ref.toLowerCase();
  if (q === "none" || q === "no section") return null;
  const spaces = await db.space.findMany({ where: { workspaceId }, select: { id: true, name: true } });
  const hit = spaces.find((s) => s.id === ref || s.name.toLowerCase() === q);
  if (!hit) throw new Error(`No section "${ref}". Known: ${spaces.map((s) => s.name).join(", ") || "none yet"}.`);
  return hit;
}

/** `yyyy-MM-dd` to noon UTC, as the app stores it, so the calendar date holds in every timezone. */
function parseDue(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) throw new Error("Dates must be yyyy-MM-dd.");
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
}

/** Distinct members, never including the owner — the app's rule for co-assignees. */
async function resolveAssignees(workspaceId: string, refs: string[], ownerId: string | null): Promise<string[]> {
  const ids = await Promise.all(refs.map(async (ref) => (await resolveMember(workspaceId, ref)).id));
  return [...new Set(ids)].filter((id) => id !== ownerId);
}

const titleArg = z.string().trim().min(3).max(200);
const stepsArg = z.array(z.string().trim().min(1).max(SUBTASK_TITLE_MAX)).max(MAX_SUBTASKS_PER_TASK);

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

/** A fresh server per connection: stdio has one, and stateless HTTP makes one per request. */
export function buildMcpServer() {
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
        steps: task.subtasks.map((s) => ({ id: s.id, title: s.title, done: s.done, assignee: s.assignee?.name ?? null })),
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

  type Entry = { type: ActivityType; summary: string; metadata?: Record<string, unknown> };

  async function logAll(workspaceId: string, actorId: string, taskId: string | null, entries: Entry[]) {
    await db.activityEvent.createMany({
      data: entries.map((e) => ({
        workspaceId,
        actorMemberId: actorId,
        taskId,
        type: e.type,
        summary: e.summary,
        metadata: (e.metadata ?? undefined) as never,
      })),
    });
  }

  async function findTask(taskId: string) {
    const task = await db.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        description: true,
        status: true,
        priority: true,
        category: true,
        labels: true,
        ownerMemberId: true,
        spaceId: true,
        dueDate: true,
        assignees: { select: { memberId: true } },
      },
    });
    if (!task) throw new Error(`No task ${taskId}.`);
    return task;
  }

  /** The task as the read tools show it, so a write answers with the result. */
  async function taskBrief(workspaceId: string, taskId: string) {
    const [task] = await loadTasks(workspaceId, { id: taskId });
    return brief(task, new Date(), await statusNames(workspaceId));
  }

  server.registerTool(
    "create_task",
    {
      description:
        "Create a task, optionally with a document, owner, people on it, section, deadline and steps. Recorded in the activity feed as the configured member. Check list_workspaces for member and section names first.",
      inputSchema: {
        workspace: workspaceArg,
        title: titleArg,
        description: z.string().max(50_000).optional().describe("The task's document, in Markdown."),
        owner: z.string().optional().describe('Member name, email or id; "me" for the configured member. Unassigned if omitted.'),
        assignees: z.array(z.string()).optional().describe("Other people on the task, beside the owner."),
        section: z.string().optional().describe("Section name. No section if omitted."),
        status: z.string().optional().describe("Status key or label. Default TODO."),
        priority: z.enum(TASK_PRIORITIES).optional().describe("Default MEDIUM."),
        category: z.enum(TASK_CATEGORIES).optional().describe("Default GENERAL."),
        labels: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
        dueDate: z.string().optional().describe("yyyy-MM-dd."),
        estimateMinutes: z.number().int().positive().max(100_000).optional(),
        steps: stepsArg.optional().describe("Checklist steps, in the order they are worked down."),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);
      const owner = args.owner
        ? args.owner.toLowerCase() === "me"
          ? actor
          : await resolveMember(ws.id, args.owner)
        : null;
      const assignees = await resolveAssignees(ws.id, args.assignees ?? [], owner?.id ?? null);
      const section = args.section ? await resolveSection(ws.id, args.section) : null;
      const status = args.status ? resolveStatus(await statusNames(ws.id), args.status) : "TODO";
      const steps = args.steps ?? [];

      const created = await db.task.create({
        data: {
          workspaceId: ws.id,
          title: args.title,
          description: args.description?.trim() || null,
          ownerMemberId: owner?.id ?? null,
          assignees: { create: assignees.map((memberId) => ({ memberId })) },
          spaceId: section?.id ?? null,
          creatorMemberId: actor.id,
          status,
          priority: args.priority ?? "MEDIUM",
          category: args.category ?? "GENERAL",
          labels: args.labels ?? [],
          dueDate: args.dueDate ? parseDue(args.dueDate) : null,
          estimateMinutes: args.estimateMinutes ?? null,
          // A person asked for it, through Claude: a commitment, not a proposal.
          confirmedByHuman: true,
          completedAt: status === "COMPLETED" ? new Date() : null,
          subtasks: { create: steps.map((title, index) => ({ title, position: (index + 1) * 100 })) },
        },
        select: { id: true },
      });

      await logAll(ws.id, actor.id, created.id, [
        {
          type: "TASK_CREATED",
          summary: steps.length > 0 ? `created “${args.title}” with ${steps.length} steps` : `created “${args.title}”`,
        },
      ]);
      return json({ created: true, as: actor.user.name, task: await taskBrief(ws.id, created.id) });
    },
  );

  server.registerTool(
    "update_task",
    {
      description:
        "Change any field of a task: title, document, status, priority, owner, people on it, section, labels, deadline. Only the fields passed change. Recorded in the activity feed as the configured member.",
      inputSchema: {
        taskId: z.string(),
        title: titleArg.optional(),
        description: z.string().max(50_000).optional().describe('Replaces the whole document (Markdown); "" clears it.'),
        status: z.string().optional().describe("Status key or label."),
        priority: z.enum(TASK_PRIORITIES).optional(),
        category: z.enum(TASK_CATEGORIES).optional(),
        owner: z.string().optional().describe('Member name, email or id; "me" for the configured member; "none" to unassign.'),
        assignees: z.array(z.string()).optional().describe("Replaces the other people on the task; [] clears them."),
        section: z.string().optional().describe('Section name, or "none".'),
        labels: z.array(z.string().trim().min(1).max(40)).max(20).optional().describe("Replaces the labels."),
        dueDate: z.string().optional().describe('yyyy-MM-dd, or "none" to clear.'),
      },
    },
    async (args) => {
      const before = await findTask(args.taskId);
      const actor = await actorFor(before.workspaceId);
      const data: Record<string, unknown> = {};
      const entries: Entry[] = [];
      const title = before.title;

      if (args.title !== undefined && args.title !== before.title) {
        data.title = args.title;
        entries.push({ type: "TASK_UPDATED", summary: `renamed “${title}” to “${args.title}”` });
      }
      if (args.description !== undefined && (args.description.trim() || null) !== before.description) {
        data.description = args.description.trim() || null;
        entries.push({ type: "TASK_UPDATED", summary: `edited the document of “${title}”` });
      }
      if (args.status !== undefined) {
        const statuses = await statusNames(before.workspaceId);
        const key = resolveStatus(statuses, args.status);
        if (key !== before.status) {
          data.status = key;
          data.completedAt = key === "COMPLETED" ? new Date() : null;
          entries.push(
            key === "COMPLETED"
              ? { type: "TASK_COMPLETED", summary: `completed “${title}”` }
              : before.status === "COMPLETED"
                ? { type: "TASK_REOPENED", summary: `reopened “${title}” as ${statuses.get(key)}` }
                : {
                    type: "TASK_STATUS_CHANGED",
                    summary: `moved “${title}” to ${statuses.get(key)}`,
                    metadata: { field: "status", from: before.status, to: key },
                  },
          );
        }
      }
      if (args.priority !== undefined && args.priority !== before.priority) {
        data.priority = args.priority;
        entries.push({
          type: "TASK_PRIORITY_CHANGED",
          summary: `set “${title}” to ${args.priority.toLowerCase()} priority`,
          metadata: { field: "priority", from: before.priority, to: args.priority },
        });
      }
      if (args.category !== undefined && args.category !== before.category) {
        data.category = args.category;
        entries.push({ type: "TASK_UPDATED", summary: `filed “${title}” as ${args.category.toLowerCase()}` });
      }

      let ownerAfter = before.ownerMemberId;
      if (args.owner !== undefined) {
        const q = args.owner.toLowerCase();
        const next = q === "none" ? null : q === "me" ? actor : await resolveMember(before.workspaceId, args.owner);
        ownerAfter = next?.id ?? null;
        if (ownerAfter !== before.ownerMemberId) {
          data.ownerMemberId = ownerAfter;
          entries.push({
            type: "TASK_OWNER_CHANGED",
            summary: next ? `reassigned “${title}” to ${next.user.name}` : `unassigned “${title}”`,
            metadata: { field: "owner", from: before.ownerMemberId, to: ownerAfter },
          });
        }
      }
      // The owner is never also a co-assignee, whichever side of the pair changed.
      const assigneesBefore = before.assignees.map((a) => a.memberId);
      const assigneesAfter =
        args.assignees !== undefined
          ? await resolveAssignees(before.workspaceId, args.assignees, ownerAfter)
          : assigneesBefore.filter((id) => id !== ownerAfter);
      if (
        assigneesAfter.length !== assigneesBefore.length ||
        assigneesAfter.some((id) => !assigneesBefore.includes(id))
      ) {
        data.assignees = { deleteMany: {}, create: assigneesAfter.map((memberId) => ({ memberId })) };
        entries.push({
          type: "TASK_OWNER_CHANGED",
          summary: `changed who is on “${title}”`,
          metadata: { field: "assignees", from: assigneesBefore, to: assigneesAfter },
        });
      }

      if (args.section !== undefined) {
        const section = await resolveSection(before.workspaceId, args.section);
        if ((section?.id ?? null) !== before.spaceId) {
          data.spaceId = section?.id ?? null;
          entries.push({
            type: "TASK_UPDATED",
            summary: section ? `filed “${title}” under ${section.name}` : `took “${title}” out of its section`,
            metadata: { field: "space", from: before.spaceId, to: section?.id ?? null },
          });
        }
      }
      if (args.labels !== undefined) {
        const labels = [...new Set(args.labels)];
        if (labels.join("\n") !== before.labels.join("\n")) {
          data.labels = labels;
          entries.push({ type: "TASK_UPDATED", summary: `relabelled “${title}”` });
        }
      }
      if (args.dueDate !== undefined) {
        const next = args.dueDate === "none" ? null : parseDue(args.dueDate);
        if ((before.dueDate?.getTime() ?? null) !== (next?.getTime() ?? null)) {
          data.dueDate = next;
          entries.push({
            type: "TASK_DUE_DATE_CHANGED",
            summary: next ? `moved “${title}” to ${next.toISOString().slice(0, 10)}` : `removed the deadline on “${title}”`,
            metadata: { field: "dueDate", to: next?.toISOString() ?? null },
          });
        }
      }

      if (entries.length === 0) return json({ changed: false, message: "Nothing to change." });
      // A person touched it, so it is a confirmed commitment and the review has happened.
      await db.task.update({ where: { id: before.id }, data: { ...data, confirmedByHuman: true, needsReview: false } });
      await logAll(before.workspaceId, actor.id, before.id, entries);
      return json({ changed: true, as: actor.user.name, did: entries.map((e) => e.summary), task: await taskBrief(before.workspaceId, before.id) });
    },
  );

  server.registerTool(
    "delete_task",
    {
      description:
        "Permanently delete a task with its steps, discussion and files. Cannot be undone — always confirm the exact task with the user first.",
      inputSchema: { taskId: z.string() },
    },
    async ({ taskId }) => {
      const task = await findTask(taskId);
      const actor = await actorFor(task.workspaceId);
      await db.task.delete({ where: { id: task.id } });
      // No taskId on the entry: the row is gone and the foreign key would cascade it away.
      await logAll(task.workspaceId, actor.id, null, [{ type: "TASK_DELETED", summary: `deleted “${task.title}”` }]);
      return json({ deleted: true, title: task.title, as: actor.user.name });
    },
  );

  server.registerTool(
    "add_steps",
    {
      description: "Add checklist steps to the end of a task's list.",
      inputSchema: {
        taskId: z.string(),
        steps: stepsArg.min(1),
        assignee: z.string().optional().describe("Who does these steps, when not the task's owner."),
      },
    },
    async (args) => {
      const task = await findTask(args.taskId);
      const actor = await actorFor(task.workspaceId);
      const assignee = args.assignee ? await resolveMember(task.workspaceId, args.assignee) : null;
      const existing = await db.subtask.aggregate({
        where: { taskId: task.id },
        _count: { _all: true },
        _max: { position: true },
      });
      const accepted = args.steps.slice(0, Math.max(0, MAX_SUBTASKS_PER_TASK - existing._count._all));
      if (accepted.length === 0) throw new Error(`A task holds at most ${MAX_SUBTASKS_PER_TASK} steps.`);
      const base = existing._max.position ?? 0;
      await db.subtask.createMany({
        data: accepted.map((title, index) => ({
          taskId: task.id,
          title,
          position: base + (index + 1) * 100,
          assigneeMemberId: assignee?.id ?? null,
        })),
      });
      await logAll(task.workspaceId, actor.id, task.id, [
        {
          type: "TASK_UPDATED",
          summary:
            accepted.length === 1
              ? `added a step to “${task.title}”: ${accepted[0]}`
              : `added ${accepted.length} steps to “${task.title}”`,
          metadata: { field: "subtasks", added: accepted.length },
        },
      ]);
      return json({ added: accepted.length, skipped: args.steps.length - accepted.length, task: await taskBrief(task.workspaceId, task.id) });
    },
  );

  server.registerTool(
    "update_step",
    {
      description: "Tick, untick, rename, reassign or delete one checklist step. Step ids come from get_task.",
      inputSchema: {
        stepId: z.string(),
        done: z.boolean().optional(),
        title: z.string().trim().min(1).max(SUBTASK_TITLE_MAX).optional(),
        assignee: z.string().optional().describe('Member name, email or id; "none" to hand it back to the owner.'),
        delete: z.boolean().optional().describe("Remove the step."),
      },
    },
    async (args) => {
      const step = await db.subtask.findUnique({
        where: { id: args.stepId },
        select: { id: true, done: true, title: true, task: { select: { id: true, workspaceId: true } } },
      });
      if (!step) throw new Error(`No step ${args.stepId}.`);
      const { workspaceId } = step.task;
      await actorFor(workspaceId);

      if (args.delete) {
        await db.subtask.delete({ where: { id: step.id } });
      } else {
        const data: Record<string, unknown> = {};
        if (args.title !== undefined) data.title = args.title;
        if (args.done !== undefined) {
          data.done = args.done;
          // Re-ticking keeps the original time; see the note on the column.
          data.completedAt = args.done ? (step.done ? undefined : new Date()) : null;
        }
        if (args.assignee !== undefined) {
          data.assigneeMemberId =
            args.assignee.toLowerCase() === "none" ? null : (await resolveMember(workspaceId, args.assignee)).id;
        }
        if (Object.keys(data).length > 0) await db.subtask.update({ where: { id: step.id }, data });
      }
      return json({ step: step.title, deleted: Boolean(args.delete), task: await taskBrief(workspaceId, step.task.id) });
    },
  );

  server.registerTool(
    "add_comment",
    {
      description: "Post a message in a task's discussion as the configured member. Confirm the wording with the user first.",
      inputSchema: { taskId: z.string(), body: z.string().min(1) },
    },
    async ({ taskId, body }) => {
      const task = await findTask(taskId);
      const actor = await actorFor(task.workspaceId);
      const comment = await db.taskComment.create({
        data: { taskId, authorMemberId: actor.id, body },
        select: { id: true },
      });
      await logAll(task.workspaceId, actor.id, taskId, [{ type: "TASK_COMMENTED", summary: `commented on “${task.title}”` }]);
      return json({ posted: true, commentId: comment.id, as: actor.user.name });
    },
  );

  return server;
}
