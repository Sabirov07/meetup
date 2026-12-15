import { db } from "@/backend/db";

/**
 * Turning a section into a process section, or back.
 *
 * A process section is a shortcut: every task filed in it shows the process
 * blocks, as if each had its own switch on. Flipping the flag changes what
 * those tasks show and nothing else — their statuses, goals, flows,
 * screenshots and sign-offs are untouched.
 *
 * The shortcut must never be the only thing holding a process together. A
 * goal, a flow and a strip of screenshots that vanish because the task was
 * dragged to another section read as lost work, so whenever a task stops
 * being a process by its section — it is moved, the section is deleted, the
 * section's switch is turned off — it becomes one in its own right first.
 *
 * Used by the app's section actions and by `manage_section` over MCP.
 */
export async function applyProcessFlag(input: {
  spaceId: string;
  workspaceId: string;
  isProcess: boolean;
}): Promise<void> {
  if (!input.isProcess) await keepProcessesOf(input.spaceId, input.workspaceId, "used");
  await db.space.updateMany({
    where: { id: input.spaceId, workspaceId: input.workspaceId },
    data: { isProcess: input.isProcess },
  });
}

/**
 * Gives the tasks of a process section their own switch, ahead of the section
 * no longer supplying it.
 *
 * `all` is for a section that is going away: every task in it was a process
 * and stays one. `used` is for the section's switch being turned off, which
 * is a request to drop the blocks — honoured for tasks that never filled
 * them in, and not for one with a goal, a flow, a screenshot or a sign-off.
 */
export async function keepProcessesOf(
  spaceId: string,
  workspaceId: string,
  which: "all" | "used",
): Promise<void> {
  const section = await db.space.findFirst({
    where: { id: spaceId, workspaceId },
    select: { isProcess: true },
  });
  if (!section?.isProcess) return;

  await db.task.updateMany({
    where: {
      spaceId,
      workspaceId,
      isProcess: false,
      ...(which === "used"
        ? {
            OR: [
              { goal: { not: null } },
              { flowchartId: { not: null } },
              { flowApprovedAt: { not: null } },
              { subtasks: { some: { screenshots: { some: {} } } } },
            ],
          }
        : {}),
    },
    data: { isProcess: true },
  });
}
