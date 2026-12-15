import { db } from "@/backend/db";
import { PROCESS_STATUS_DEFAULTS } from "@/shared/domain/process";
import { BUILTIN_STATUS_DEFAULTS, STATUS_POSITION_STEP } from "@/shared/domain/statuses";

/**
 * Gives a workspace the five process stages, if it does not have them.
 *
 * They are rows in the same table as every other status, so everything that
 * resolves a status key — the board, the feed, the connector — finds them
 * without learning a second place to look. They are written the first time a
 * section is made a process section rather than for every workspace up front:
 * a team that never opens one should not find five stages it never asked for
 * in its status list.
 *
 * Marked built-in, which is what makes them renameable but not deletable.
 * They land just before Completed when that is the last column, so a mixed
 * list still ends on the status that means done.
 */
export async function ensureProcessStatuses(workspaceId: string): Promise<void> {
  let existing = await db.taskStatusDefinition.findMany({
    where: { workspaceId },
    select: { id: true, key: true, position: true },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });

  // A workspace made before statuses were rows has none until first read.
  if (existing.length === 0) {
    await db.taskStatusDefinition.createMany({
      data: BUILTIN_STATUS_DEFAULTS.map((s) => ({
        workspaceId,
        key: s.key,
        tone: s.tone,
        position: s.position,
        builtin: true,
      })),
      skipDuplicates: true,
    });
    existing = await db.taskStatusDefinition.findMany({
      where: { workspaceId },
      select: { id: true, key: true, position: true },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
  }

  const missing = PROCESS_STATUS_DEFAULTS.filter((d) => !existing.some((e) => e.key === d.key));
  if (missing.length === 0) return;

  const last = existing[existing.length - 1];
  const completed = existing.find((e) => e.key === "COMPLETED");
  const completedIsLast = completed !== undefined && completed.id === last?.id;
  const base = completedIsLast ? completed.position : (last?.position ?? 0) + STATUS_POSITION_STEP;

  await db.$transaction(async (tx) => {
    if (completedIsLast) {
      await tx.taskStatusDefinition.update({
        where: { id: completed.id },
        data: { position: base + missing.length * STATUS_POSITION_STEP },
      });
    }
    await tx.taskStatusDefinition.createMany({
      data: missing.map((status, index) => ({
        workspaceId,
        key: status.key,
        tone: status.tone,
        position: base + index * STATUS_POSITION_STEP,
        builtin: true,
      })),
      skipDuplicates: true,
    });
  });
}
