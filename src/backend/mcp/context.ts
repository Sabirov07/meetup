/**
 * What every Meetup MCP tool shares: the reads, the lookups that turn a name
 * a person typed into a row, and the write plumbing.
 *
 * The readers in `backend/data` are not reused: they are `server-only` and
 * lean on the Next.js session, and neither exists in a stdio process. The
 * select below mirrors `taskSelect` in `backend/data/tasks.ts`.
 *
 * Writes are made as the member named by MEETUP_MEMBER_EMAIL and land in the
 * activity feed exactly as the same edit in the app would. Without that
 * variable every write tool refuses, and the server is read-only.
 */

import { z } from "zod";
import { db } from "@/backend/db";
import type { ActivityType } from "@/generated/prisma/client";
import { getDictionary, translate } from "@/shared/i18n";
import {
  daysUntil,
  isOverdue,
  smartExplanation,
  smartScore,
  unmetDependencies,
} from "@/shared/domain/priority";
import { MAX_SUBTASKS_PER_TASK, SUBTASK_TITLE_MAX } from "@/shared/domain/subtasks";
import type { TaskView } from "@/shared/domain/types";
import { normaliseOrigin } from "@/shared/origin";
import { STAGE_NAME, STEP_ACTORS, stageOf } from "@/shared/domain/process";
import {
  isDormantProcess,
  processFields,
  subtaskSelect,
  taskSpaceSelect,
  toProcessView,
  toSpaceRef,
  toSubtaskRef,
} from "@/backend/process/shape";

export const dictionary = getDictionary("en");
export const t = (key: Parameters<typeof translate>[2], vars?: Parameters<typeof translate>[3]) =>
  translate(dictionary, "en", key, vars);

export const DAY_MS = 24 * 60 * 60 * 1000;
export const STALE_DAYS = 7;

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/**
 * Where the app is, so a tool can hand back a link that opens.
 *
 * Without this Claude has only an id, and an id is not something a person can
 * click: it either invents a URL from one it saw earlier — which is a guess —
 * or tells the user to go and find the task by its title. So every result
 * that names a task, a page, a flowchart or a meeting carries its address.
 *
 * `MEETUP_APP_URL` wins where it is set. The HTTP route passes the origin it
 * was reached on as the fallback, which is by construction an address that
 * works. The stdio server has no request to read one from, so there the
 * variable is the only source — and without it a result says `path` instead
 * of `url`, which is honest about being half an address.
 */
let appOrigin: string | null = normaliseOrigin(process.env.MEETUP_APP_URL);

export function configureLinks(fallback?: string | null): void {
  appOrigin = normaliseOrigin(process.env.MEETUP_APP_URL) ?? normaliseOrigin(fallback);
}

/** The app's own routes, kept in one place so no tool spells a path by hand. */
export const appPath = {
  /** Opens the task's drawer over the list everyone in the workspace sees. */
  task: (id: string) => `/all-tasks?task=${encodeURIComponent(id)}`,
  page: (id: string) => `/knowledge/${encodeURIComponent(id)}`,
  flowchart: (id: string) => `/flowcharts/${encodeURIComponent(id)}`,
  meeting: (id: string) => `/meetings/${encodeURIComponent(id)}`,
  section: (id: string) => `/spaces/${encodeURIComponent(id)}`,
};

/**
 * A link to spread into a result: `{ url }` when the app's address is known,
 * `{ path }` when only the route is. `key` names it when a result carries
 * more than one, e.g. `flowchartUrl`.
 */
export function linkFor(path: string, key = "url"): Record<string, string> {
  if (appOrigin) return { [key]: `${appOrigin}${path}` };
  return { [key === "url" ? "path" : key.replace(/Url$/, "Path")]: path };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export const memberSelect = {
  id: true,
  role: true,
  jobTitle: true,
  user: { select: { id: true, name: true, email: true, accentToken: true } },
} as const;

export const taskSelect = {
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
  space: { select: taskSpaceSelect },
  owner: { select: memberSelect },
  assignees: { select: { member: { select: memberSelect } }, orderBy: { createdAt: "asc" } },
  creator: { select: memberSelect },
  sourceMeeting: { select: { id: true, title: true } },
  dependencies: { select: { dependsOnTask: { select: { id: true, title: true, status: true } } } },
  dependents: { select: { task: { select: { id: true, title: true, status: true } } } },
  subtasks: { select: subtaskSelect, orderBy: { position: "asc" } },
  ...processFields,
  _count: { select: { comments: true } },
} as const;

type MemberRow = {
  id: string;
  role: "ADMINISTRATOR" | "MEMBER";
  jobTitle: string | null;
  user: { id: string; name: string; email: string; accentToken: string };
};

export function member(row: MemberRow) {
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

export async function loadTasks(workspaceId: string, where: Record<string, unknown> = {}): Promise<TaskView[]> {
  const rows = await db.task.findMany({
    where: { workspaceId, ...where },
    select: taskSelect,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({
    ...row,
    space: toSpaceRef(row.space),
    process: toProcessView(row, row.space, member),
    dormantProcess: isDormantProcess(row, row.space),
    owner: row.owner ? member(row.owner) : null,
    assignees: row.assignees.map((a) => member(a.member)).filter((m) => m.id !== row.owner?.id),
    creator: row.creator ? member(row.creator) : null,
    dueDate: row.dueDate?.toISOString() ?? null,
    dependencies: row.dependencies.map((d) => d.dependsOnTask),
    dependents: row.dependents.map((d) => d.task),
    subtasks: row.subtasks.map((s) => toSubtaskRef(s, member)),
    commentCount: row._count.comments,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  }));
}

/** Resolves a workspace by id or (case-insensitive) name; the only one if omitted. */
export async function resolveWorkspace(ref?: string) {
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

/** Resolves a member by id, email, name fragment, or "me", within a workspace. */
export async function resolveMember(workspaceId: string, ref: string) {
  const members = await db.workspaceMember.findMany({ where: { workspaceId }, select: memberSelect });
  // "me" is the configured member, so "assign it to me" works wherever a person is named.
  const q = (ref.toLowerCase() === "me" ? (process.env.MEETUP_MEMBER_EMAIL ?? ref) : ref).toLowerCase();
  const hit =
    members.find((m) => m.id === ref || m.user.email.toLowerCase() === q) ??
    members.find((m) => m.user.name.toLowerCase().includes(q));
  if (!hit) throw new Error(`No member "${ref}". Known: ${members.map((m) => m.user.name).join(", ")}.`);
  return hit;
}

/** Everyone `@` can mention in a workspace's discussions. */
export async function people(workspaceId: string): Promise<{ id: string; name: string }[]> {
  const members = await db.workspaceMember.findMany({ where: { workspaceId }, select: { id: true, user: { select: { name: true } } } });
  return members.map((m) => ({ id: m.id, name: m.user.name }));
}

export async function statusNames(workspaceId: string): Promise<Map<string, string>> {
  const defs = await db.taskStatusDefinition.findMany({ where: { workspaceId }, select: { key: true, label: true } });
  // A process stage has no label of its own unless the team renamed it.
  const names = new Map(
    defs.map((d) => {
      const stage = stageOf(d.key);
      return [d.key, d.label || (stage && stage !== "DONE" ? STAGE_NAME[stage] : d.key)];
    }),
  );
  for (const key of ["TODO", "IN_PROGRESS", "BLOCKED", "COMPLETED"]) if (!names.has(key)) names.set(key, key);
  return names;
}

/** A status key from its key or label, as a person would type either. */
export function resolveStatus(statuses: Map<string, string>, ref: string): string {
  const q = ref.toLowerCase();
  const key = [...statuses].find(([k, label]) => k.toLowerCase() === q || label.toLowerCase() === q)?.[0];
  if (!key) throw new Error(`No status "${ref}". Known: ${[...statuses.values()].join(", ")}.`);
  return key;
}

/** A section id from its name; null for "none" / "No section". */
export async function resolveSection(workspaceId: string, ref: string): Promise<{ id: string; name: string } | null> {
  const q = ref.toLowerCase();
  if (q === "none" || q === "no section") return null;
  const spaces = await db.space.findMany({ where: { workspaceId }, select: { id: true, name: true } });
  const hit = spaces.find((s) => s.id === ref || s.name.toLowerCase() === q);
  if (!hit) throw new Error(`No section "${ref}". Known: ${spaces.map((s) => s.name).join(", ") || "none yet"}.`);
  return hit;
}

/** `yyyy-MM-dd` to noon UTC, as the app stores it, so the calendar date holds in every timezone. */
export function parseDue(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) throw new Error("Dates must be yyyy-MM-dd.");
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
}

/** Distinct members, never including the owner — the app's rule for co-assignees. */
export async function resolveAssignees(workspaceId: string, refs: string[], ownerId: string | null): Promise<string[]> {
  const ids = await Promise.all(refs.map(async (ref) => (await resolveMember(workspaceId, ref)).id));
  return [...new Set(ids)].filter((id) => id !== ownerId);
}

export const titleArg = z.string().trim().min(3).max(200);
export const stepsArg = z.array(z.string().trim().min(1).max(SUBTASK_TITLE_MAX)).max(MAX_SUBTASKS_PER_TASK);

/** Who performs a step, as a person would type it: "client", "Supplier". */
export const actorArg = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.enum(STEP_ACTORS))
  .describe("Who performs the step in the process: client, supplier, admin or system.");

/**
 * A step as the tools accept it: a bare title, or a title with who performs
 * it and which box of the task's flow it describes.
 */
export const stepArg = z.union([
  z.string().trim().min(1).max(SUBTASK_TITLE_MAX),
  z.object({
    title: z.string().trim().min(1).max(SUBTASK_TITLE_MAX),
    actor: actorArg.optional(),
    flowNodeId: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .optional()
      .describe("Id of the box in the task's flowchart this step describes (from get_task or get_flowchart)."),
  }),
]);
export const richStepsArg = z.array(stepArg).max(MAX_SUBTASKS_PER_TASK);

export function normaliseStep(step: z.infer<typeof stepArg>) {
  return typeof step === "string"
    ? { title: step, actor: null, flowNodeId: null }
    : { title: step.title, actor: step.actor ?? null, flowNodeId: step.flowNodeId ?? null };
}

/** The compact shape Claude reasons over: enough to rank, not the whole document. */
export function brief(task: TaskView, now: Date, statuses: Map<string, string>) {
  const days = daysUntil(task.dueDate, now);
  return {
    id: task.id,
    title: task.title,
    ...linkFor(appPath.task(task.id)),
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

export const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

export const workspaceArg = z
  .string()
  .optional()
  .describe("Workspace id or name. Optional when there is only one, or MEETUP_WORKSPACE is set.");

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export async function actorFor(workspaceId: string) {
  const email = process.env.MEETUP_MEMBER_EMAIL;
  if (!email) throw new Error("Read-only: set MEETUP_MEMBER_EMAIL in the MCP config to allow changes.");
  return resolveMember(workspaceId, email);
}

export type Entry = { type: ActivityType; summary: string; metadata?: Record<string, unknown> };

/** What an activity entry points at, so the feed can link to it. Omit for something deleted. */
export type Link = { taskId?: string; meetingId?: string; knowledgeDocId?: string };

export async function logAll(workspaceId: string, actorId: string, link: Link, entries: Entry[]) {
  await db.activityEvent.createMany({
    data: entries.map((e) => ({
      workspaceId,
      actorMemberId: actorId,
      ...link,
      type: e.type,
      summary: e.summary,
      metadata: (e.metadata ?? undefined) as never,
    })),
  });
}

export async function findTask(taskId: string) {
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
export async function taskBrief(workspaceId: string, taskId: string) {
  const [task] = await loadTasks(workspaceId, { id: taskId });
  return brief(task, new Date(), await statusNames(workspaceId));
}
