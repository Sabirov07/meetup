import { db } from "@/backend/db";
import { readImageSize } from "@/backend/images/dimensions";
import { MAX_IMAGE_BYTES, formatBytes, isAcceptedImage } from "@/shared/doc/attachments";
import {
  MAX_SCREENSHOTS_PER_STEP,
  SCREENSHOT_CAPTION_MAX,
  type ScreenshotKind,
} from "@/shared/domain/process";
import { ProcessError, assertCanEdit, loadProcessTask, type ProcessTask } from "./access";

/**
 * A step's screenshots.
 *
 * The image is stored as an `Attachment` on the step's task — the same table,
 * the same size cap and the same workspace-checked route as an image pasted
 * into a document — with a `StepScreenshot` row beside it saying which step it
 * belongs to, where it sits in the strip, what it shows and whether it is a
 * mock or the real screen.
 *
 * Used by the upload route and by `attach_step_screenshot` over MCP, so both
 * apply the same limits and the same rule about who may attach.
 */

/** The step, with the task it is on loaded the way the process rules read it. */
export async function loadStep(
  stepId: string,
  workspaceId?: string,
): Promise<{ stepId: string; task: ProcessTask }> {
  const step = await db.subtask.findFirst({
    where: { id: stepId, ...(workspaceId ? { task: { workspaceId } } : {}) },
    select: { id: true, taskId: true },
  });
  if (!step) throw new ProcessError("errors.subtask.gone");
  const task = await loadProcessTask(step.taskId, workspaceId);
  if (!task) throw new ProcessError("errors.task.gone");
  return { stepId: step.id, task };
}

/** Only the basename, and only ever used as a label and a download name. */
function safeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop()?.trim() ?? "";
  return (base || "screenshot").slice(0, 120);
}

export async function attachStepScreenshot(input: {
  stepId: string;
  workspaceId?: string;
  actorMemberId: string;
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  caption?: string | null;
  kind: ScreenshotKind;
}): Promise<{ id: string; task: ProcessTask }> {
  const { stepId, task } = await loadStep(input.stepId, input.workspaceId);
  assertCanEdit(task, input.actorMemberId);

  const mimeType = input.mimeType.toLowerCase();
  if (!isAcceptedImage(mimeType)) throw new ProcessError("errors.screenshot.notImage");
  if (input.bytes.byteLength === 0) throw new ProcessError("errors.upload.empty");
  if (input.bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ProcessError("errors.upload.overLimit", {
      size: formatBytes(input.bytes.byteLength),
      limit: formatBytes(MAX_IMAGE_BYTES),
    });
  }

  const step = task.subtasks.find((s) => s.id === stepId);
  const existing = step?.screenshots ?? [];
  if (existing.length >= MAX_SCREENSHOTS_PER_STEP) {
    throw new ProcessError("errors.screenshot.tooMany", { max: MAX_SCREENSHOTS_PER_STEP });
  }

  const size = readImageSize(input.bytes);
  const last = existing.reduce((max, shot) => Math.max(max, shot.position), 0);

  const created = await db.attachment.create({
    data: {
      workspaceId: task.workspaceId,
      taskId: task.id,
      uploadedByMemberId: input.actorMemberId,
      filename: safeFilename(input.filename),
      mimeType,
      byteSize: input.bytes.byteLength,
      width: size?.width ?? null,
      height: size?.height ?? null,
      // Prisma's Bytes wants its own backing buffer, not a view into a larger one.
      data: new Uint8Array(input.bytes),
      stepScreenshot: {
        create: {
          subtaskId: stepId,
          caption: input.caption?.trim().slice(0, SCREENSHOT_CAPTION_MAX) || null,
          kind: input.kind,
          position: last + 100,
        },
      },
    },
    select: { stepScreenshot: { select: { id: true } } },
  });

  return { id: created.stepScreenshot!.id, task };
}

/** The screenshot, with its task loaded and the caller's right to edit checked. */
export async function loadScreenshotForEdit(
  screenshotId: string,
  workspaceId: string | undefined,
  actorMemberId: string,
) {
  const shot = await db.stepScreenshot.findFirst({
    where: {
      id: screenshotId,
      ...(workspaceId ? { subtask: { task: { workspaceId } } } : {}),
    },
    select: { id: true, attachmentId: true, subtaskId: true, subtask: { select: { taskId: true } } },
  });
  if (!shot) throw new ProcessError("errors.screenshot.gone");
  const task = await loadProcessTask(shot.subtask.taskId, workspaceId);
  if (!task) throw new ProcessError("errors.task.gone");
  assertCanEdit(task, actorMemberId);
  return { shot, task };
}

/** Removes the image and its row together: the row cascades from the attachment. */
export async function deleteStepScreenshots(attachmentIds: string[]): Promise<void> {
  if (attachmentIds.length === 0) return;
  await db.attachment.deleteMany({ where: { id: { in: attachmentIds } } });
}
