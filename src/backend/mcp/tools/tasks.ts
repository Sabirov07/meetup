/** Tasks: reading and ranking them, and every change to one, its steps and its discussion. */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import { rehomeSharedAttachments } from "@/backend/attachments/rehome";
import { daysUntil, isOverdue, sortTasks, unmetDependencies } from "@/shared/domain/priority";
import { buildRecommendations } from "@/shared/domain/recommendations";
import { parseFlowchartDocument } from "@/shared/domain/flowchart";
import { mentionsIn } from "@/shared/domain/mentions";
import { notifyOfMessage, renotifyMentions } from "@/backend/notifications/discussion";
import { MAX_SUBTASKS_PER_TASK, SUBTASK_TITLE_MAX } from "@/shared/domain/subtasks";
import { TASK_CATEGORIES, TASK_PRIORITIES, type TaskView } from "@/shared/domain/types";
import {
  GOAL_MAX,
  SIGN_OFF_HOLDER,
  SIGN_OFF_NAME,
  isRetiredProcessStatus,
  linkableNodes,
  nextSignOff,
  reviewStateOf,
  signOffGaps,
  stepsWithoutRealScreenshot,
} from "@/shared/domain/process";
import { assertCanEdit, assertCanEditTask, loadProcessTask } from "@/backend/process/access";
import { afterFlowSwapped } from "@/backend/process/flow";
import { deleteStepScreenshots } from "@/backend/process/screenshots";
import {
  DAY_MS,
  STALE_DAYS,
  actorArg,
  actorFor,
  appPath,
  brief,
  findTask,
  json,
  linkFor,
  loadTasks,
  logAll,
  people,
  parseDue,
  resolveAssignees,
  resolveMember,
  resolveSection,
  resolveStatus,
  normaliseStep,
  resolveWorkspace,
  richStepsArg,
  statusNames,
  t,
  taskBrief,
  titleArg,
  workspaceArg,
  type Entry,
} from "../context";

/** The app's own ceiling on one discussion message. */
const COMMENT_MAX = 4000;

/**
 * Refuses a step tied to a box that is not in the task's flow. A stale id
 * would leave the step pointing at nothing, and the flow's box unclickable.
 */
function assertBoxesExist(
  document: unknown,
  steps: { flowNodeId: string | null }[],
): void {
  const wanted = steps.map((step) => step.flowNodeId).filter((id): id is string => Boolean(id));
  if (wanted.length === 0) return;
  if (!document) throw new Error("This task has no flowchart yet, so a step cannot be tied to a box.");
  const boxes = linkableNodes(parseFlowchartDocument(document));
  const missing = wanted.find((id) => !boxes.some((box) => box.id === id));
  if (missing) {
    throw new Error(
      `No box "${missing}" in this task's flow. Boxes: ${boxes.map((box) => `${box.id} (${box.label})`).join(", ")}.`,
    );
  }
}

/** A process task's goal, flow and review, as Claude reads them. Null for an ordinary task. */
function describeProcess(task: TaskView) {
  const process = task.process;
  if (!process) return null;
  const when = (approval: { by: { name: string } | null; at: string } | null) =>
    approval ? { by: approval.by?.name ?? null, at: approval.at.slice(0, 16) } : null;
  const label = new Map((process.flow?.document.nodes ?? []).map((node) => [node.id, node.label]));

  const review = reviewStateOf(process, task.subtasks);
  const next = nextSignOff(review);
  const gaps = next ? signOffGaps(next, review) : [];
  const holder = next ? (SIGN_OFF_HOLDER[next] === "pm" ? process.pmReviewer : process.ceo) : null;

  return {
    // Why it is one: its own switch, or the section it is filed in.
    because: process.bySection ? "its section is a process section" : "switched on for this task",
    goal: process.goal,
    assignee: (task.owner ?? task.creator)?.name ?? null,
    pmReviewer: process.pmReviewer?.name ?? null,
    ceo: process.ceo?.name ?? null,
    // Three sign-offs, in order. They sit beside the task's status and never
    // change it.
    review: {
      signOffs: {
        flow: when(process.flowApproval),
        build: when(process.pmApproval),
        result: when(process.ceoApproval),
      },
      next: next ? SIGN_OFF_NAME[next] : null,
      // Empty means it is on the reviewer; otherwise this is what to add.
      stillNeeds: gaps,
      waitingOn: next && gaps.length === 0 ? (holder?.name ?? null) : null,
      stepsWithoutRealScreenshot: stepsWithoutRealScreenshot(task.subtasks).map((s) => s.title),
    },
    flow: process.flow
      ? {
          flowchartId: process.flow.id,
          boxes: process.flow.document.nodes.map((node) => ({
            id: node.id,
            kind: node.kind,
            label: node.label,
            step: task.subtasks.findIndex((s) => s.flowNodeId === node.id) + 1 || null,
          })),
          arrows: process.flow.document.edges.map(
            (edge) =>
              `${label.get(edge.from)} →${edge.label ? ` [${edge.label}]` : ""} ${label.get(edge.to)}`,
          ),
        }
      : null,
    libraryPageId: process.knowledgeDocId,
    ...(process.knowledgeDocId ? linkFor(appPath.page(process.knowledgeDocId), "libraryPageUrl") : {}),
    ...(process.flow ? linkFor(appPath.flowchart(process.flow.id), "flowchartUrl") : {}),
  };
}

export function registerTaskTools(server: McpServer) {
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
      description:
        "Everything about one task: its document, steps, dependencies, discussion and recent history. For a process task also its goal, its flow (boxes and arrows), each step's actor, flow box and screenshots, and its review: which of the three sign-offs were given and by whom, which is next, and what the task still needs before it.",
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
          select: { id: true, body: true, kind: true, createdAt: true, editedAt: true, author: { select: { user: { select: { name: true } } } } },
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
        process: describeProcess(task),
        // Said in the result, because an agent reading "process: null" has
        // no other way to learn what would make it otherwise.
        ...(task.process
          ? {}
          : {
              processNote:
                "Not a process task. To make it one where it is, use update_task with process: true (plus goal and flowchartId), then update_step with flowNodeId and actor; its section and status stay as they are. To draft a new one, use create_process. If those tools or fields are missing from your tool list, the list is out of date: ask the user to reconnect the Meetup connector.",
            }),
        steps: task.subtasks.map((s, index) => ({
          id: s.id,
          number: index + 1,
          title: s.title,
          description: s.description,
          done: s.done,
          assignee: s.assignee?.name ?? null,
          actor: s.actor?.toLowerCase() ?? null,
          flowNodeId: s.flowNodeId,
          screenshots: s.screenshots.map((shot) => ({
            id: shot.id,
            kind: shot.kind.toLowerCase(),
            caption: shot.caption,
            url: shot.url,
          })),
        })),
        discussion: comments.map((c) => ({
          id: c.id,
          by: c.kind === "AI_ANSWER" ? "assistant" : (c.author?.user.name ?? "someone"),
          at: c.createdAt.toISOString(),
          edited: c.editedAt !== null,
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

  server.registerTool(
    "create_task",
    {
      description:
        "Create a task, optionally with a document, owner, people on it, section, deadline and steps. Recorded in the activity feed as the configured member. Check list_workspaces for member and section names first. Pass process: true to make it a process task (goal, flow, steps with screenshots, review) in whatever section and status it is given; to draft a whole process with its flow and linked steps in one call, use create_process.",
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
        steps: richStepsArg
          .optional()
          .describe("Steps, in order: plain titles, or { title, actor, flowNodeId } for a process."),
        goal: z
          .string()
          .trim()
          .max(GOAL_MAX)
          .optional()
          .describe("For a process task: two or three lines on what it solves and why."),
        flowchartId: z
          .string()
          .optional()
          .describe("For a process task: the flowchart drawn inside it (from create_flowchart)."),
        process: z
          .boolean()
          .optional()
          .describe("Make it a process task. Implied when goal or flowchartId is passed."),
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
      // A goal or a flow is only shown on a process, so writing one asks for it.
      const isProcess = args.process ?? Boolean(args.goal?.trim() || args.flowchartId);
      const status = args.status ? resolveStatus(await statusNames(ws.id), args.status) : "TODO";
      const steps = (args.steps ?? []).map(normaliseStep);

      const flow = args.flowchartId
        ? await db.flowchart.findFirst({
            where: { id: args.flowchartId, workspaceId: ws.id },
            select: { id: true, document: true },
          })
        : null;
      if (args.flowchartId && !flow) throw new Error(`No flowchart ${args.flowchartId} in this workspace.`);
      assertBoxesExist(flow?.document, steps);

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
          goal: args.goal?.trim() || null,
          flowchartId: flow?.id ?? null,
          isProcess,
          // A person asked for it, through Claude: a commitment, not a proposal.
          confirmedByHuman: true,
          completedAt: status === "COMPLETED" ? new Date() : null,
          subtasks: {
            create: steps.map((step, index) => ({
              title: step.title,
              actor: step.actor,
              flowNodeId: step.flowNodeId,
              position: (index + 1) * 100,
            })),
          },
        },
        select: { id: true },
      });

      await logAll(ws.id, actor.id, { taskId: created.id }, [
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
        "Change any field of a task: title, document, status, priority, owner, people on it, section, labels, deadline — and, for a process task, its goal, flowchart and PM reviewer. Only the fields passed change. Recorded in the activity feed as the configured member. process: true makes any task a process where it is, keeping its section and status. A process's status is set like any other task's; its review is separate (three sign-offs, given by people in the app). A process's goal, flow and reviewer are its assignee's and PM reviewer's to change.",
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
        goal: z.string().trim().max(GOAL_MAX).optional().describe('A process\'s goal; "" clears it.'),
        flowchartId: z
          .string()
          .optional()
          .describe('The flowchart drawn inside a process task, or "none". Changing it clears the sign-offs already given, so the flow is agreed again.'),
        pmReviewer: z
          .string()
          .optional()
          .describe('The one PM who reviews a process task: member name, email or id; "none" for the workspace\'s reviewer.'),
        process: z
          .boolean()
          .optional()
          .describe("Make the task a process (goal, flow, steps with screenshots, review), or turn that off. Nothing else about the task changes. Has no effect on a task whose section is a process section."),
      },
    },
    async (args) => {
      const before = await findTask(args.taskId);
      const actor = await actorFor(before.workspaceId);
      const data: Record<string, unknown> = {};
      const entries: Entry[] = [];
      const title = before.title;

      // The same rules the app's own action applies; see `updateTask`.
      const process = await loadProcessTask(before.id, before.workspaceId);
      if (!process) throw new Error(`No task ${args.taskId}.`);
      const sectionAfter =
        args.section !== undefined ? await resolveSection(before.workspaceId, args.section) : undefined;
      // What is reviewed is the assignee's and the PM's to change. Turning the
      // blocks off hides it; turning them on is how a process starts, and is
      // anyone's to do.
      const touchesContent =
        args.goal !== undefined ||
        args.flowchartId !== undefined ||
        args.pmReviewer !== undefined ||
        args.process === false;
      if (process.isProcess && touchesContent) assertCanEdit(process, actor.id);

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
        if (isRetiredProcessStatus(key)) throw new Error(`No status "${args.status}".`);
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

      if (args.goal !== undefined && (args.goal.trim() || null) !== process.goal) {
        data.goal = args.goal.trim() || null;
        entries.push({ type: "TASK_UPDATED", summary: `edited the goal of “${title}”` });
      }
      let flowSwapped = false;
      if (args.flowchartId !== undefined) {
        const next = args.flowchartId.toLowerCase() === "none" ? null : args.flowchartId;
        if (next) {
          const chart = await db.flowchart.findFirst({
            where: { id: next, workspaceId: before.workspaceId },
            select: { id: true },
          });
          if (!chart) throw new Error(`No flowchart ${next} in this workspace.`);
        }
        if (next !== process.flowchartId) {
          data.flowchartId = next;
          flowSwapped = true;
          entries.push({
            type: "TASK_UPDATED",
            summary: next ? `attached a flow to “${title}”` : `removed the flow from “${title}”`,
            metadata: { field: "flowchart", from: process.flowchartId, to: next },
          });
        }
      }
      if (args.pmReviewer !== undefined) {
        const next =
          args.pmReviewer.toLowerCase() === "none"
            ? null
            : await resolveMember(before.workspaceId, args.pmReviewer);
        if ((next?.id ?? null) !== process.pmReviewerMemberId) {
          data.pmReviewerMemberId = next?.id ?? null;
          entries.push({
            type: "TASK_UPDATED",
            summary: next
              ? `made ${next.user.name} the PM reviewer of “${title}”`
              : `cleared the PM reviewer of “${title}”`,
            metadata: { field: "pmReviewer", from: process.pmReviewerMemberId, to: next?.id ?? null },
          });
        }
      }

      // Writing a goal or a flow onto an ordinary task asks for the blocks
      // that show them, unless the call says otherwise.
      const wantsProcess =
        args.process ??
        (!process.isProcess && (Boolean(args.goal?.trim()) || (flowSwapped && data.flowchartId !== null))
          ? true
          : undefined);
      // A process stays one wherever it is filed: one that was a process only
      // because of its section takes the switch with it as it leaves.
      const leaving = sectionAfter !== undefined && (sectionAfter?.id ?? null) !== before.spaceId;
      if (wantsProcess === undefined && leaving && process.isProcess && !process.ownSwitch) {
        data.isProcess = true;
      } else if (wantsProcess !== undefined && wantsProcess !== process.ownSwitch) {
        data.isProcess = wantsProcess;
        entries.push({
          type: "TASK_UPDATED",
          summary: wantsProcess ? `made “${title}” a process` : `turned the process blocks off for “${title}”`,
          metadata: { field: "isProcess", to: wantsProcess },
        });
      }

      if (args.section !== undefined) {
        const section = sectionAfter ?? null;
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
      await logAll(before.workspaceId, actor.id, { taskId: before.id }, entries);
      // A different flow is a changed flow: what was signed off on the old one
      // is signed off again.
      const cleared = flowSwapped
        ? await afterFlowSwapped({ taskId: before.id, actorMemberId: actor.id })
        : [];
      return json({
        changed: true,
        as: actor.user.name,
        did: entries.map((e) => e.summary),
        ...(cleared.length > 0 ? { signOffsCleared: true } : {}),
        task: await taskBrief(before.workspaceId, before.id),
      });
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
      // A process is its author's and its PM reviewer's to delete.
      await assertCanEditTask(task.id, task.workspaceId, actor.id);
      // Files another task or page still shows are handed to it, not deleted.
      await rehomeSharedAttachments({ kind: "task", id: task.id }, task.workspaceId);
      await db.task.delete({ where: { id: task.id } });
      // No taskId on the entry: the row is gone and the foreign key would cascade it away.
      await logAll(task.workspaceId, actor.id, {}, [{ type: "TASK_DELETED", summary: `deleted “${task.title}”` }]);
      return json({ deleted: true, title: task.title, as: actor.user.name });
    },
  );

  server.registerTool(
    "add_steps",
    {
      description:
        "Add steps to the end of a task's list. Each is a plain title, or { title, actor, flowNodeId } for a process task: actor is who performs it (client, supplier, admin, system) and flowNodeId is the box in the task's flowchart it describes.",
      inputSchema: {
        taskId: z.string(),
        steps: richStepsArg.min(1),
        assignee: z.string().optional().describe("Who does these steps, when not the task's owner."),
      },
    },
    async (args) => {
      const task = await findTask(args.taskId);
      const actor = await actorFor(task.workspaceId);
      const process = await assertCanEditTask(task.id, task.workspaceId, actor.id);
      const steps = args.steps.map(normaliseStep);
      assertBoxesExist(process.flowchart?.document, steps);
      const assignee = args.assignee ? await resolveMember(task.workspaceId, args.assignee) : null;
      const existing = await db.subtask.aggregate({
        where: { taskId: task.id },
        _count: { _all: true },
        _max: { position: true },
      });
      const accepted = steps.slice(0, Math.max(0, MAX_SUBTASKS_PER_TASK - existing._count._all));
      if (accepted.length === 0) throw new Error(`A task holds at most ${MAX_SUBTASKS_PER_TASK} steps.`);
      const base = existing._max.position ?? 0;
      // One step per box: a box named here is taken from whichever step had it.
      const claimed = accepted.map((step) => step.flowNodeId).filter((id): id is string => Boolean(id));
      if (claimed.length > 0) {
        await db.subtask.updateMany({
          where: { taskId: task.id, flowNodeId: { in: claimed } },
          data: { flowNodeId: null },
        });
      }
      await db.subtask.createMany({
        data: accepted.map((step, index) => ({
          taskId: task.id,
          title: step.title,
          actor: step.actor,
          flowNodeId: step.flowNodeId,
          position: base + (index + 1) * 100,
          assigneeMemberId: assignee?.id ?? null,
        })),
      });
      await logAll(task.workspaceId, actor.id, { taskId: task.id }, [
        {
          type: "TASK_UPDATED",
          summary:
            accepted.length === 1
              ? `added a step to “${task.title}”: ${accepted[0]!.title}`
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
      description:
        "Tick, untick, rename, reassign or delete one step, or — for a process task — set who performs it and which box of the flow it describes. Step ids come from get_task. Deleting a step deletes its screenshots.",
      inputSchema: {
        stepId: z.string(),
        done: z.boolean().optional(),
        title: z.string().trim().min(1).max(SUBTASK_TITLE_MAX).optional(),
        assignee: z.string().optional().describe('Member name, email or id; "none" to hand it back to the owner.'),
        actor: z
          .union([actorArg, z.literal("none")])
          .optional()
          .describe('Who performs the step: client, supplier, admin or system; "none" clears it.'),
        flowNodeId: z
          .string()
          .optional()
          .describe('Id of the box in the task\'s flowchart this step describes; "none" unties it.'),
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
      const actor = await actorFor(workspaceId);
      const process = await assertCanEditTask(step.task.id, workspaceId, actor.id);

      if (args.delete) {
        const shots = process.subtasks.find((s) => s.id === step.id)?.screenshots ?? [];
        await deleteStepScreenshots(shots.map((shot) => shot.attachmentId));
        await db.subtask.delete({ where: { id: step.id } });
      } else {
        const data: Record<string, unknown> = {};
        if (args.title !== undefined) data.title = args.title;
        if (args.actor !== undefined) data.actor = args.actor === "none" ? null : args.actor;
        if (args.flowNodeId !== undefined) {
          const nodeId = args.flowNodeId.toLowerCase() === "none" ? null : args.flowNodeId;
          assertBoxesExist(process.flowchart?.document, [{ flowNodeId: nodeId }]);
          if (nodeId) {
            // One step per box, so the box always opens one step.
            await db.subtask.updateMany({
              where: { taskId: step.task.id, flowNodeId: nodeId, NOT: { id: step.id } },
              data: { flowNodeId: null },
            });
          }
          data.flowNodeId = nodeId;
        }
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
      description:
        "Post a message in a task's discussion as the configured member. @Name mentions a teammate. Confirm the wording with the user first.",
      inputSchema: { taskId: z.string(), body: z.string().trim().min(1).max(COMMENT_MAX) },
    },
    async ({ taskId, body }) => {
      const task = await findTask(taskId);
      const actor = await actorFor(task.workspaceId);
      const { memberIds } = mentionsIn(body, await people(task.workspaceId));
      const comment = await db.taskComment.create({
        // mentionsAi stays false: an @ai answer is written by the app's own assistant, not over MCP.
        data: { taskId, authorMemberId: actor.id, kind: "MESSAGE", body, mentionedMemberIds: memberIds },
        select: { id: true },
      });
      await notifyOfMessage({
        taskId,
        commentId: comment.id,
        authorMemberId: actor.id,
        mentionedMemberIds: memberIds,
      });
      await logAll(task.workspaceId, actor.id, { taskId }, [
        {
          type: "TASK_COMMENTED",
          summary: `commented on “${task.title}”`,
          metadata: memberIds.length > 0 ? { mentioned: memberIds } : undefined,
        },
      ]);
      return json({ posted: true, commentId: comment.id, as: actor.user.name });
    },
  );

  server.registerTool(
    "manage_comment",
    {
      description:
        "Edit or delete a message in a task's discussion. Comment ids come from get_task. Allowed on the configured member's own messages, or anyone's when they are an administrator — the app's rule.",
      inputSchema: {
        action: z.enum(["edit", "delete"]),
        commentId: z.string(),
        body: z.string().trim().min(1).max(COMMENT_MAX).optional().describe("The new text, for edit."),
      },
    },
    async (args) => {
      const row = await db.taskComment.findUnique({
        where: { id: args.commentId },
        select: {
          id: true,
          kind: true,
          authorMemberId: true,
          answers: { select: { authorMemberId: true } },
          task: { select: { id: true, workspaceId: true } },
        },
      });
      if (!row) throw new Error(`No comment ${args.commentId}.`);
      const actor = await actorFor(row.task.workspaceId);
      // An assistant answer belongs to whoever asked the question it answers.
      const ownerId = row.kind === "AI_ANSWER" ? row.answers?.authorMemberId : row.authorMemberId;
      if (ownerId !== actor.id && actor.role !== "ADMINISTRATOR") {
        throw new Error("That message is someone else's, and only an administrator may change it.");
      }

      if (args.action === "delete") {
        await db.taskComment.delete({ where: { id: row.id } });
        return json({ deleted: true });
      }
      if (!args.body) throw new Error("Pass the new text as body.");
      if (row.kind !== "MESSAGE") throw new Error("An assistant answer cannot be edited, only deleted.");
      const { memberIds } = mentionsIn(args.body, await people(row.task.workspaceId));
      await db.taskComment.update({
        where: { id: row.id },
        data: { body: args.body, mentionedMemberIds: memberIds, mentionsAi: false, editedAt: new Date() },
      });
      await renotifyMentions({
        taskId: row.task.id,
        commentId: row.id,
        authorMemberId: row.authorMemberId,
        mentionedMemberIds: memberIds,
      });
      return json({ edited: true });
    },
  );

  server.registerTool(
    "link_tasks",
    {
      description:
        "Make one task wait on another (add), or undo that (remove). A task cannot wait on itself, and a link that would close a loop is refused.",
      inputSchema: {
        action: z.enum(["add", "remove"]),
        taskId: z.string().describe("The task that waits."),
        dependsOnTaskId: z.string().describe("The task that must finish first."),
      },
    },
    async ({ action, taskId, dependsOnTaskId }) => {
      const task = await findTask(taskId);
      const blocker = await findTask(dependsOnTaskId);
      if (task.workspaceId !== blocker.workspaceId) throw new Error("Both tasks must be in the same workspace.");
      const actor = await actorFor(task.workspaceId);

      if (action === "remove") {
        const removed = await db.taskDependency.deleteMany({ where: { taskId, dependsOnTaskId } });
        if (removed.count > 0) {
          await logAll(task.workspaceId, actor.id, { taskId }, [
            { type: "TASK_UPDATED", summary: `“${task.title}” no longer waits on “${blocker.title}”` },
          ]);
        }
        return json({ removed: removed.count > 0, task: await taskBrief(task.workspaceId, taskId) });
      }

      if (taskId === dependsOnTaskId) throw new Error("A task cannot wait on itself.");
      // Walk everything the blocker already waits on; reaching this task means the link closes a loop.
      const edges = await db.taskDependency.findMany({
        where: { task: { workspaceId: task.workspaceId } },
        select: { taskId: true, dependsOnTaskId: true },
      });
      const waitsOn = new Map<string, string[]>();
      for (const edge of edges) waitsOn.set(edge.taskId, [...(waitsOn.get(edge.taskId) ?? []), edge.dependsOnTaskId]);
      const seen = new Set<string>();
      const stack = [dependsOnTaskId];
      while (stack.length) {
        const current = stack.pop()!;
        if (current === taskId) throw new Error(`“${blocker.title}” already waits on “${task.title}”, so this would be a loop.`);
        if (seen.has(current)) continue;
        seen.add(current);
        stack.push(...(waitsOn.get(current) ?? []));
      }
      await db.taskDependency.upsert({
        where: { taskId_dependsOnTaskId: { taskId, dependsOnTaskId } },
        create: { taskId, dependsOnTaskId },
        update: {},
      });
      await logAll(task.workspaceId, actor.id, { taskId }, [
        { type: "TASK_UPDATED", summary: `made “${task.title}” wait on “${blocker.title}”` },
      ]);
      return json({ linked: true, task: await taskBrief(task.workspaceId, taskId) });
    },
  );
}
