import { db } from "@/backend/db";
import { splitCommentImages } from "@/shared/domain/comment-images";

/**
 * Telling people that something was said to them in a discussion.
 *
 * Two things count as "said to them". Being named with an @mention is the
 * plain one. The other is a reply: a discussion is one flat thread, so a
 * message posted in it is an answer to whoever has already written there, and
 * those people hear about it the way anyone hears about a reply to a thread
 * they are in.
 *
 * No `server-only` here: the MCP connector posts messages too, from outside
 * the web server, and its messages have to reach people the same way.
 */

export type NotificationView = {
  id: string;
  kind: "MENTION" | "REPLY";
  taskId: string;
  taskTitle: string;
  /** The message it is about, so an open thread can tell whether it already shows it. */
  commentId: string;
  /** Who wrote the message. Null when they have left, or when it is the assistant. */
  actorName: string | null;
  /** The message is the assistant's answer. */
  fromAi: boolean;
  /** The start of what was written, on one line. Empty for a picture with no words. */
  excerpt: string;
  hasImage: boolean;
  createdAt: string;
};

/** Enough to act on from the bell; an older backlog is read in the tasks themselves. */
const MAX_LISTED = 30;
const EXCERPT_CHARS = 140;

/**
 * Records who a newly posted message is for.
 *
 * Never throws. The message is already stored by the time this runs, and a
 * notification that could not be written must not turn a posted message into
 * an error on the screen of the person who wrote it.
 */
export async function notifyOfMessage(input: {
  taskId: string;
  commentId: string;
  /** Who wrote it — they are never told about their own message. */
  authorMemberId: string | null;
  /** Members named in it, as resolved when it was posted. */
  mentionedMemberIds: string[];
}): Promise<void> {
  try {
    // Everyone who had already written in this discussion.
    const earlier = await db.taskComment.findMany({
      where: {
        taskId: input.taskId,
        kind: "MESSAGE",
        authorMemberId: { not: null },
        id: { not: input.commentId },
      },
      select: { authorMemberId: true },
      distinct: ["authorMemberId"],
    });

    const recipients = new Map<string, "MENTION" | "REPLY">();
    for (const row of earlier) {
      if (row.authorMemberId) recipients.set(row.authorMemberId, "REPLY");
    }
    // A mention is the more direct of the two, so it wins where both apply.
    for (const memberId of input.mentionedMemberIds) recipients.set(memberId, "MENTION");
    if (input.authorMemberId) recipients.delete(input.authorMemberId);

    await write(input.taskId, input.commentId, recipients);
  } catch (error) {
    console.error("[notifications] could not notify of a message", error);
  }
}

/**
 * Tells whoever asked `@ai` that the answer has arrived.
 *
 * Only them: the assistant was answering one person's question, and the rest
 * of the thread did not ask.
 */
export async function notifyOfAnswer(input: {
  taskId: string;
  answerCommentId: string;
  askedByMemberId: string | null;
}): Promise<void> {
  if (!input.askedByMemberId) return;
  try {
    await write(
      input.taskId,
      input.answerCommentId,
      new Map([[input.askedByMemberId, "REPLY" as const]]),
    );
  } catch (error) {
    console.error("[notifications] could not notify of an answer", error);
  }
}

/**
 * Brings the mentions on an edited message up to date.
 *
 * Someone newly named is told; someone no longer named, and who has not read
 * it yet, is not left with a notification for a message that no longer
 * mentions them. People told because it was a reply are left alone — it still
 * is one.
 */
export async function renotifyMentions(input: {
  taskId: string;
  commentId: string;
  authorMemberId: string | null;
  mentionedMemberIds: string[];
}): Promise<void> {
  try {
    await db.notification.deleteMany({
      where: {
        commentId: input.commentId,
        kind: "MENTION",
        readAt: null,
        recipientMemberId: { notIn: input.mentionedMemberIds },
      },
    });

    const recipients = new Map<string, "MENTION" | "REPLY">();
    for (const memberId of input.mentionedMemberIds) recipients.set(memberId, "MENTION");
    if (input.authorMemberId) recipients.delete(input.authorMemberId);
    await write(input.taskId, input.commentId, recipients);
  } catch (error) {
    console.error("[notifications] could not update mentions", error);
  }
}

async function write(
  taskId: string,
  commentId: string,
  recipients: Map<string, "MENTION" | "REPLY">,
): Promise<void> {
  if (recipients.size === 0) return;
  await db.notification.createMany({
    data: [...recipients].map(([recipientMemberId, kind]) => ({
      recipientMemberId,
      kind,
      taskId,
      commentId,
    })),
    // One message reaches a person once; a second reason changes nothing.
    skipDuplicates: true,
  });
}

/** What this person has not read yet, newest first. */
export async function listUnreadNotifications(
  memberId: string,
  workspaceId: string,
): Promise<NotificationView[]> {
  const rows = await db.notification.findMany({
    where: { recipientMemberId: memberId, readAt: null, task: { workspaceId } },
    orderBy: { createdAt: "desc" },
    take: MAX_LISTED,
    select: {
      id: true,
      kind: true,
      taskId: true,
      commentId: true,
      createdAt: true,
      task: { select: { title: true } },
      comment: {
        select: {
          kind: true,
          body: true,
          author: { select: { user: { select: { name: true } } } },
        },
      },
    },
  });

  return rows.map((row) => {
    const { text, images } = splitCommentImages(row.comment.body);
    const line = text.replace(/\s+/g, " ").trim();
    return {
      id: row.id,
      kind: row.kind,
      taskId: row.taskId,
      taskTitle: row.task.title,
      commentId: row.commentId,
      actorName: row.comment.author?.user.name ?? null,
      fromAi: row.comment.kind === "AI_ANSWER",
      excerpt: line.length > EXCERPT_CHARS ? `${line.slice(0, EXCERPT_CHARS - 1)}…` : line,
      hasImage: images.length > 0,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

/**
 * Marks this person's notifications read: those on one task's discussion, or
 * all of them. Only ever their own — the member id comes from the session.
 */
export async function markNotificationsRead(
  memberId: string,
  workspaceId: string,
  taskId?: string,
): Promise<void> {
  await db.notification.updateMany({
    where: {
      recipientMemberId: memberId,
      readAt: null,
      task: { workspaceId },
      ...(taskId ? { taskId } : {}),
    },
    data: { readAt: new Date() },
  });
}
