"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/backend/db";
import { requireSessionForAction } from "@/backend/auth/guards";
import { getTask } from "@/backend/data/tasks";
import { getTranslator } from "@/backend/i18n/locale";
import { message } from "@/backend/i18n/message";
import { ProcessError, assertCanEditTask, loadProcessTask, memberName } from "@/backend/process/access";
import { drawFlowFromSteps } from "@/backend/process/flow";
import { performProcessAction } from "@/backend/process/gates";
import type { PageLabels } from "@/backend/process/publish";
import { deleteStepScreenshots, loadScreenshotForEdit, loadStep } from "@/backend/process/screenshots";
import { bcp47 } from "@/shared/i18n";
import {
  MAX_SCREENSHOTS_PER_STEP,
  PROCESS_ACTIONS,
  SCREENSHOT_CAPTION_MAX,
  SCREENSHOT_KINDS,
  STEP_ACTORS,
  authorIdOf,
} from "@/shared/domain/process";
import type { TaskView } from "@/shared/domain/types";
import { fail, guarded, ok, type ActionResult } from "./shared";

/**
 * Writes for the process half of a task: its review sign-offs, its flow, and
 * the screenshots on its steps.
 *
 * The rules themselves live in `backend/process`, shared with the MCP tools;
 * these actions are the session, the language and the reply. Like every task
 * action they answer with the whole task, so the drawer reconciles from one
 * shape.
 */

/** The task as every surface reads it, after a write to its process half. */
async function respond(taskId: string, workspaceId: string): Promise<ActionResult<TaskView>> {
  const task = await getTask(taskId, workspaceId);
  if (!task) return fail(await message("errors.task.goneShort"));
  refresh();
  return ok(task);
}

/**
 * The fixed words of the library page, in the approver's language, and the
 * line that says who stood behind this version of the process.
 */
async function pageLabels(taskId: string, workspaceId: string, approver: string): Promise<PageLabels> {
  const { t, locale } = await getTranslator();
  const task = await loadProcessTask(taskId, workspaceId);
  const author = task ? await memberName(authorIdOf(task.parties)) : null;
  const reviewer = task ? await memberName(task.parties.pmReviewerId) : null;

  const date = new Intl.DateTimeFormat(bcp47[locale], { dateStyle: "long" }).format(new Date());
  const intro = [
    t("process.page.approved", { name: approver, date }),
    author ? t("process.page.builtBy", { name: author }) : "",
    reviewer ? t("process.page.reviewedBy", { name: reviewer }) : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    goal: t("process.goal"),
    flow: t("process.flow"),
    steps: t("process.steps"),
    intro,
    actor: Object.fromEntries(
      STEP_ACTORS.map((actor) => [actor, t(`process.actor.${actor}`)]),
    ) as PageLabels["actor"],
  };
}

const actionInput = z.object({
  taskId: z.string().min(1),
  action: z.enum(PROCESS_ACTIONS),
  comment: z.string().max(4000).nullable().optional(),
});

/** One move in a process's review: a sign-off given, or the latest one taken back. */
export async function runProcessAction(
  raw: z.input<typeof actionInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = actionInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.task.changeInvalid"));

    await performProcessAction({
      taskId: parsed.data.taskId,
      workspaceId: session.workspace.id,
      actorMemberId: session.member.id,
      action: parsed.data.action,
      comment: parsed.data.comment,
      pageLabels:
        parsed.data.action === "APPROVE_RESULT"
          ? await pageLabels(parsed.data.taskId, session.workspace.id, session.member.name)
          : undefined,
    });

    return respond(parsed.data.taskId, session.workspace.id);
  });
}

/** Draws the task's flow from its steps and attaches it. */
export async function drawTaskFlow(taskId: string): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const task = await assertCanEditTask(taskId, session.workspace.id, session.member.id);
    if (!task.isProcess) throw new ProcessError("errors.process.notProcess");

    await drawFlowFromSteps({ task, actorMemberId: session.member.id });

    return respond(taskId, session.workspace.id);
  });
}

const screenshotInput = z.object({
  id: z.string().min(1),
  caption: z.string().trim().max(SCREENSHOT_CAPTION_MAX).nullable().optional(),
  kind: z.enum(SCREENSHOT_KINDS).optional(),
});

/** Changes what a screenshot says it shows, or whether it is a mock or real. */
export async function updateStepScreenshot(
  raw: z.input<typeof screenshotInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = screenshotInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.screenshot.invalid"));

    const { shot, task } = await loadScreenshotForEdit(
      parsed.data.id,
      session.workspace.id,
      session.member.id,
    );

    const data: { caption?: string | null; kind?: (typeof SCREENSHOT_KINDS)[number] } = {};
    if (parsed.data.caption !== undefined) data.caption = parsed.data.caption || null;
    if (parsed.data.kind !== undefined) data.kind = parsed.data.kind;
    if (Object.keys(data).length > 0) {
      await db.stepScreenshot.update({ where: { id: shot.id }, data });
    }

    return respond(task.id, session.workspace.id);
  });
}

export async function deleteStepScreenshot(id: string): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const { shot, task } = await loadScreenshotForEdit(id, session.workspace.id, session.member.id);
    await deleteStepScreenshots([shot.attachmentId]);
    return respond(task.id, session.workspace.id);
  });
}

const reorderInput = z.object({
  stepId: z.string().min(1),
  orderedIds: z.array(z.string().min(1)).max(MAX_SCREENSHOTS_PER_STEP),
});

/** Persists a hand-arranged order of one step's screenshots. */
export async function reorderStepScreenshots(
  raw: z.input<typeof reorderInput>,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = reorderInput.safeParse(raw);
    if (!parsed.success) return fail(await message("errors.screenshot.invalid"));

    const { stepId, task } = await loadStep(parsed.data.stepId, session.workspace.id);
    await assertCanEditTask(task.id, session.workspace.id, session.member.id);

    // Only screenshots that really are on this step, so a payload naming
    // another step's cannot reposition them.
    const owned = new Set(
      task.subtasks.find((step) => step.id === stepId)?.screenshots.map((shot) => shot.id) ?? [],
    );
    await db.$transaction(
      parsed.data.orderedIds
        .filter((id) => owned.has(id))
        .map((id, index) =>
          db.stepScreenshot.update({ where: { id }, data: { position: (index + 1) * 100 } }),
        ),
    );

    return respond(task.id, session.workspace.id);
  });
}
