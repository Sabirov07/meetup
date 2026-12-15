import { db } from "@/backend/db";

/**
 * Turning a section into a process section, or back.
 *
 * A process section is a shortcut: every task filed in it shows the process
 * blocks, as if each had its own switch on. Flipping the flag changes what
 * those tasks show and nothing else — their statuses, goals, flows,
 * screenshots and sign-offs are untouched, and switching it off again only
 * hides the blocks on tasks that are not processes in their own right.
 *
 * Used by the app's section actions and by `manage_section` over MCP.
 */
export async function applyProcessFlag(input: {
  spaceId: string;
  workspaceId: string;
  isProcess: boolean;
}): Promise<void> {
  await db.space.updateMany({
    where: { id: input.spaceId, workspaceId: input.workspaceId },
    data: { isProcess: input.isProcess },
  });
}
