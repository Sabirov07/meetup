import { db } from "@/backend/db";
import { PROCESS_STATUS_PREFIX, STAGE_STATUS } from "@/shared/domain/process";
import { ensureProcessStatuses } from "./statuses";

/**
 * Turning a section into a process section, or back.
 *
 * The flag is what decides whether a task shows the process blocks, so
 * flipping it is the whole of "turn the blocks on for this section": no task
 * moves and nothing is deleted. The one thing that has to follow is the
 * status, because the two kinds of section do not share a flow.
 *
 * Switching on: open work becomes a draft — it has not been through any gate.
 * Finished work stays finished; reopening every completed task because a
 * setting changed would bury the board.
 *
 * Switching off: a review stage means nothing on an ordinary board, so a task
 * in one goes back to "To do". The goal, flow, screenshots and approvals stay
 * on the row, hidden, and reappear if the switch is turned on again.
 *
 * Used by the app's section actions and by `manage_section` over MCP.
 */
export async function applyProcessFlag(input: {
  spaceId: string;
  workspaceId: string;
  isProcess: boolean;
}): Promise<{ movedTasks: number }> {
  const { spaceId, workspaceId, isProcess } = input;

  if (isProcess) await ensureProcessStatuses(workspaceId);

  return db.$transaction(async (tx) => {
    await tx.space.update({ where: { id: spaceId }, data: { isProcess } });

    const moved = isProcess
      ? await tx.task.updateMany({
          where: {
            workspaceId,
            spaceId,
            NOT: [{ status: "COMPLETED" }, { status: { startsWith: PROCESS_STATUS_PREFIX } }],
          },
          data: { status: STAGE_STATUS.DRAFT, completedAt: null },
        })
      : await tx.task.updateMany({
          where: { workspaceId, spaceId, status: { startsWith: PROCESS_STATUS_PREFIX } },
          data: { status: "TODO", completedAt: null },
        });

    return { movedTasks: moved.count };
  });
}

/**
 * The section process tasks go to when a caller does not name one: the first
 * process section, made on the spot — as "Processes" — if the workspace has
 * none yet.
 */
export async function defaultProcessSection(input: {
  workspaceId: string;
  actorMemberId: string;
  name: string;
  description: string;
}): Promise<{ id: string; name: string; created: boolean }> {
  const existing = await db.space.findFirst({
    where: { workspaceId: input.workspaceId, isProcess: true },
    select: { id: true, name: true },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  if (existing) return { ...existing, created: false };

  await ensureProcessStatuses(input.workspaceId);

  // A section of that name may already exist as an ordinary one; then it is
  // the one meant, and it becomes a process section rather than gaining a twin.
  const sameName = await db.space.findFirst({
    where: { workspaceId: input.workspaceId, name: input.name },
    select: { id: true, name: true },
  });
  if (sameName) {
    await applyProcessFlag({ spaceId: sameName.id, workspaceId: input.workspaceId, isProcess: true });
    return { ...sameName, created: false };
  }

  const last = await db.space.findFirst({
    where: { workspaceId: input.workspaceId },
    select: { position: true },
    orderBy: { position: "desc" },
  });
  const created = await db.space.create({
    data: {
      workspaceId: input.workspaceId,
      name: input.name,
      description: input.description,
      colorToken: "blue",
      position: (last?.position ?? 0) + 100,
      isProcess: true,
      createdByMemberId: input.actorMemberId,
    },
    select: { id: true, name: true },
  });
  await db.activityEvent.create({
    data: {
      workspaceId: input.workspaceId,
      actorMemberId: input.actorMemberId,
      type: "SPACE_CREATED",
      summary: `created the “${created.name}” process section`,
      metadata: { space: created.name },
    },
  });
  return { ...created, created: true };
}
