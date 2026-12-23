import { db } from "@/backend/db";
import { attachmentUrl } from "@/shared/doc/attachments";

type Owner = { kind: "task"; id: string } | { kind: "knowledge"; id: string };

/**
 * Hands a document's attachments to whoever else is still showing them, before
 * that document is deleted.
 *
 * An attachment belongs to the task or page it was added to and is deleted
 * with it — that cascade is what keeps the table from filling with files
 * nobody can reach. But what a document holds is the attachment's address in
 * plain Markdown, and text gets moved: a note drafted in one task and pasted
 * into another's discussion carries the address along, and deleting the draft
 * would then take the image out from under the note that is still there.
 *
 * So anything this document owns that another task, discussion or page in the
 * same workspace still points at changes owner first, and the cascade removes
 * only what nobody else shows. Nothing is copied: it is one `UPDATE` per new
 * owner, and the bytes never leave the database.
 *
 * Returns how many attachments were kept.
 */
export async function rehomeSharedAttachments(owner: Owner, workspaceId: string): Promise<number> {
  const owned = await db.attachment.findMany({
    where: {
      workspaceId,
      ...(owner.kind === "task" ? { taskId: owner.id } : { knowledgeDocId: owner.id }),
    },
    select: { id: true },
  });
  if (owned.length === 0) return 0;

  const urls = owned.map((attachment) => attachmentUrl(attachment.id));
  const anyOf = <Field extends string>(field: Field) =>
    urls.map((url) => ({ [field]: { contains: url } }) as Record<Field, { contains: string }>);

  const notThisTask = owner.kind === "task" ? { not: owner.id } : undefined;
  const notThisPage = owner.kind === "knowledge" ? { not: owner.id } : undefined;

  const [tasks, steps, comments, pages, versions] = await Promise.all([
    db.task.findMany({
      where: { workspaceId, id: notThisTask, OR: anyOf("description") },
      select: { id: true, description: true },
    }),
    // A step's own document is part of the task it sits on.
    db.subtask.findMany({
      where: { task: { workspaceId }, taskId: notThisTask, OR: anyOf("description") },
      select: { taskId: true, description: true },
    }),
    db.taskComment.findMany({
      where: { task: { workspaceId }, taskId: notThisTask, OR: anyOf("body") },
      select: { taskId: true, body: true },
    }),
    db.knowledgeDoc.findMany({
      where: { workspaceId, id: notThisPage, OR: anyOf("body") },
      select: { id: true, body: true },
    }),
    // What a page said before it was approved again is still readable, so its
    // pictures are still in use.
    db.knowledgeDocVersion.findMany({
      where: { knowledgeDoc: { workspaceId }, knowledgeDocId: notThisPage, OR: anyOf("body") },
      select: { knowledgeDocId: true, body: true },
    }),
  ]);

  // A current document before a discussion, and a discussion before a page's
  // history: the attachment goes where it is most likely to be looked at, and
  // so where deleting it later would be most deliberate.
  const moves = new Map<string, { to: Owner; ids: string[] }>();
  for (const [index, { id }] of owned.entries()) {
    const url = urls[index];
    const task =
      tasks.find((row) => mentions(row.description, url)) ??
      stepTask(steps.find((row) => mentions(row.description, url)));
    const comment = task ? undefined : comments.find((row) => mentions(row.body, url));
    const page = task || comment ? undefined : pages.find((row) => mentions(row.body, url));
    const version =
      task || comment || page ? undefined : versions.find((row) => mentions(row.body, url));

    const to: Owner | null = task
      ? { kind: "task", id: task.id }
      : comment
        ? { kind: "task", id: comment.taskId }
        : page
          ? { kind: "knowledge", id: page.id }
          : version
            ? { kind: "knowledge", id: version.knowledgeDocId }
            : null;
    if (!to) continue;

    const key = `${to.kind}:${to.id}`;
    const move = moves.get(key) ?? { to, ids: [] };
    move.ids.push(id);
    moves.set(key, move);
  }
  if (moves.size === 0) return 0;

  // Both columns are written in the one statement: the table's CHECK allows
  // exactly one owner, so setting one and clearing the other cannot be split.
  const results = await db.$transaction(
    [...moves.values()].map(({ to, ids }) =>
      db.attachment.updateMany({
        where: { id: { in: ids }, workspaceId },
        data:
          to.kind === "task"
            ? { taskId: to.id, knowledgeDocId: null }
            : { taskId: null, knowledgeDocId: to.id },
      }),
    ),
  );
  return results.reduce((total, result) => total + result.count, 0);
}

/** The task a step sits on, in the shape the task rows have. */
function stepTask(step: { taskId: string } | undefined): { id: string } | undefined {
  return step ? { id: step.taskId } : undefined;
}

/**
 * True when `text` points at exactly this attachment. The character after the
 * address is checked because one id can be the start of another, and `contains`
 * in the query above cannot tell those apart.
 */
function mentions(text: string | null, url: string): boolean {
  if (!text) return false;
  let from = text.indexOf(url);
  while (from !== -1) {
    const next = text[from + url.length];
    if (next === undefined || !/[A-Za-z0-9_-]/.test(next)) return true;
    from = text.indexOf(url, from + 1);
  }
  return false;
}
