"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/backend/db";
import {
  assertMemberInWorkspace,
  assertSubtaskInWorkspace,
  assertTaskInWorkspace,
  requireSessionForAction,
} from "@/backend/auth/guards";
import { getTask } from "@/backend/data/tasks";
import { message } from "@/backend/i18n/message";
import {
  MAX_SUBTASKS_PER_TASK,
  SUBTASK_DESCRIPTION_MAX,
  SUBTASK_TITLE_MAX,
  parseSubtaskLines,
} from "@/shared/domain/subtasks";
import type { TaskView } from "@/shared/domain/types";
import { STEP_ACTORS, linkableNodes } from "@/shared/domain/process";
import { assertCanEditTask } from "@/backend/process/access";
import { deleteStepScreenshots } from "@/backend/process/screenshots";
import { fail, guarded, logActivity, ok, type ActionResult } from "./shared";

/**
 * A task's checklist.
 *
 * Every action returns the whole task, as the task actions do, so the drawer
 * and the board rows reconcile from one shape instead of patching a nested
 * list by hand.
 *
 * Only `addSubtasks` writes to the activity feed. Ticking a step is the most
 * frequent interaction in the app — someone works down a list of eight in a
 * couple of minutes — and a feed that recorded each one would bury the
 * reassignments and deadline changes a colleague actually needs to see.
 *
 * On a process task the steps are part of what is reviewed, so every write
 * here first asks the process rules whether this person may edit — which, for
 * an ordinary task, is always yes.
 */

const addInput = z.object({
  taskId: z.string().min(1),
  /**
   * Raw text, not a parsed array: one typed line, or a pasted list. Splitting
   * it here rather than in the client is what guarantees the number of steps
   * created is the number the button promised.
   */
  text: z.string().max(20_000),
});

export async function addSubtasks(
  raw: z.input<typeof addInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = addInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.subtask.invalid"));

    const task = await assertTaskInWorkspace(parsed.data.taskId, session.workspace.id);
    await assertCanEditTask(task.id, session.workspace.id, session.member.id);
    const titles = parseSubtaskLines(parsed.data.text);
    if (titles.length === 0) return fail(await message("errors.subtask.empty"));

    const existing = await db.subtask.aggregate({
      where: { taskId: task.id },
      _count: { _all: true },
      _max: { position: true },
    });

    const room = MAX_SUBTASKS_PER_TASK - existing._count._all;
    if (room <= 0) {
      return fail(await message("errors.subtask.tooMany"));
    }

    // Over the ceiling, the first N are kept rather than the whole paste
    // rejected: someone who pasted a hundred and one lines wants the hundred.
    const accepted = titles.slice(0, room);
    const base = existing._max.position ?? 0;

    await db.subtask.createMany({
      data: accepted.map((title, index) => ({
        taskId: task.id,
        title,
        // Sparse, and continuing from the end of the list.
        position: base + (index + 1) * 100,
      })),
    });

    await logActivity({
      workspaceId: session.workspace.id,
      actorMemberId: session.member.id,
      type: "TASK_UPDATED",
      summary:
        accepted.length === 1
          ? `added a step to “${task.title}”: ${accepted[0]}`
          : `added ${accepted.length} steps to “${task.title}”`,
      taskId: task.id,
      metadata: { field: "subtasks", added: accepted.length },
    });

    return respond(task.id, session.workspace.id);
  });
}

const doneInput = z.object({ id: z.string().min(1), done: z.boolean() });

export async function setSubtaskDone(
  raw: z.input<typeof doneInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = doneInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.subtask.invalid"));

    const subtask = await assertSubtaskInWorkspace(parsed.data.id, session.workspace.id);
    await assertCanEditTask(subtask.taskId, session.workspace.id, session.member.id);

    await db.subtask.update({
      where: { id: subtask.id },
      data: {
        done: parsed.data.done,
        // Re-ticking something already ticked keeps the original time; see the
        // note on the column.
        completedAt: parsed.data.done
          ? subtask.done
            ? undefined
            : new Date()
          : null,
      },
    });

    return respond(subtask.taskId, session.workspace.id);
  });
}

const renameInput = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1, "errors.subtask.empty").max(SUBTASK_TITLE_MAX),
});

export async function renameSubtask(
  raw: z.input<typeof renameInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = renameInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.subtask.invalid"));

    const subtask = await assertSubtaskInWorkspace(parsed.data.id, session.workspace.id);
    await assertCanEditTask(subtask.taskId, session.workspace.id, session.member.id);
    await db.subtask.update({
      where: { id: subtask.id },
      data: { title: parsed.data.title },
    });

    return respond(subtask.taskId, session.workspace.id);
  });
}

const describeInput = z.object({
  id: z.string().min(1),
  description: z.string().max(SUBTASK_DESCRIPTION_MAX).nullable(),
});

/**
 * Writes a step's own document.
 *
 * Saved as it is typed, like a task's document, so it stays out of the
 * activity feed for the same reason ticking a step does.
 */
export async function describeSubtask(
  raw: z.input<typeof describeInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = describeInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.subtask.invalid"));

    const subtask = await assertSubtaskInWorkspace(parsed.data.id, session.workspace.id);
    await assertCanEditTask(subtask.taskId, session.workspace.id, session.member.id);
    await db.subtask.update({
      where: { id: subtask.id },
      data: { description: parsed.data.description?.trim() ? parsed.data.description : null },
    });

    return respond(subtask.taskId, session.workspace.id);
  });
}

const assignInput = z.object({ id: z.string().min(1), memberId: z.string().min(1).nullable() });

/** Hands one step to a member, or back to nobody in particular. */
export async function assignSubtask(
  raw: z.input<typeof assignInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = assignInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.subtask.invalid"));

    const subtask = await assertSubtaskInWorkspace(parsed.data.id, session.workspace.id);
    await assertCanEditTask(subtask.taskId, session.workspace.id, session.member.id);
    if (parsed.data.memberId) {
      await assertMemberInWorkspace(parsed.data.memberId, session.workspace.id);
    }

    await db.subtask.update({
      where: { id: subtask.id },
      data: { assigneeMemberId: parsed.data.memberId },
    });

    return respond(subtask.taskId, session.workspace.id);
  });
}

export async function deleteSubtask(id: string): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const subtask = await assertSubtaskInWorkspace(id, session.workspace.id);
    const task = await assertCanEditTask(subtask.taskId, session.workspace.id, session.member.id);

    // The step's screenshots are images on the task; left behind they would
    // be bytes nothing points at, so they go with the step.
    const shots = task.subtasks.find((step) => step.id === subtask.id)?.screenshots ?? [];
    await deleteStepScreenshots(shots.map((shot) => shot.attachmentId));
    await db.subtask.delete({ where: { id: subtask.id } });
    return respond(subtask.taskId, session.workspace.id);
  });
}

const stepInput = z.object({
  id: z.string().min(1),
  /** Who performs the step in the process; null clears it. */
  actor: z.enum(STEP_ACTORS).nullable().optional(),
  /** The box in the task's flow this step is drawn as; null unties it. */
  flowNodeId: z.string().min(1).max(40).nullable().optional(),
});

/**
 * The two things a step carries as part of a process: who performs it, and
 * which box of the flow it describes. Absent keys are left alone.
 */
export async function updateStep(
  raw: z.input<typeof stepInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = stepInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.subtask.invalid"));

    const subtask = await assertSubtaskInWorkspace(parsed.data.id, session.workspace.id);
    const task = await assertCanEditTask(subtask.taskId, session.workspace.id, session.member.id);

    const data: { actor?: (typeof STEP_ACTORS)[number] | null; flowNodeId?: string | null } = {};
    if (parsed.data.actor !== undefined) data.actor = parsed.data.actor;
    if (parsed.data.flowNodeId !== undefined) {
      const nodeId = parsed.data.flowNodeId;
      // Only a box that is really in this task's flow: a stale id from a
      // chart that has since been redrawn would tie the step to nothing.
      const known = task.flowchart ? linkableNodes(task.flowchart.document) : [];
      if (nodeId !== null && !known.some((node) => node.id === nodeId)) {
        return fail(await message("errors.process.boxGone"));
      }
      data.flowNodeId = nodeId;
    }

    if (Object.keys(data).length > 0) {
      await db.$transaction(async (tx) => {
        // One step per box: tying this step to a box unties whichever step
        // had it, so a click on the box always has one place to go.
        if (data.flowNodeId) {
          await tx.subtask.updateMany({
            where: { taskId: task.id, flowNodeId: data.flowNodeId, NOT: { id: subtask.id } },
            data: { flowNodeId: null },
          });
        }
        await tx.subtask.update({ where: { id: subtask.id }, data });
      });
    }

    return respond(subtask.taskId, session.workspace.id);
  });
}

const reorderInput = z.object({
  taskId: z.string().min(1),
  orderedIds: z.array(z.string().min(1)).max(MAX_SUBTASKS_PER_TASK),
});

/** Persists a hand-arranged order, the way `reorderTasks` does for the board. */
export async function reorderSubtasks(
  raw: z.input<typeof reorderInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = reorderInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.subtask.invalid"));

    const task = await assertTaskInWorkspace(parsed.data.taskId, session.workspace.id);
    await assertCanEditTask(task.id, session.workspace.id, session.member.id);

    // Only steps that really are on this task, so a payload naming someone
    // else's list cannot reposition it.
    const owned = await db.subtask.findMany({
      where: { taskId: task.id },
      select: { id: true },
    });
    const ownedIds = new Set(owned.map((subtask) => subtask.id));

    await db.$transaction(
      parsed.data.orderedIds
        .filter((id) => ownedIds.has(id))
        .map((id, index) =>
          db.subtask.update({ where: { id }, data: { position: (index + 1) * 100 } }),
        ),
    );

    return respond(task.id, session.workspace.id);
  });
}

/** The task as every surface reads it, after a write to its checklist. */
async function respond(
  taskId: string,
  workspaceId: string,
): Promise<ActionResult<TaskView>> {
  const task = await getTask(taskId, workspaceId);
  if (!task) return fail(await message("errors.task.goneShort"));
  refresh();
  return ok(task);
}
