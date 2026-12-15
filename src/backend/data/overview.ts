import "server-only";

import { db } from "@/backend/db";
import { STAGE_STATUS } from "@/shared/domain/process";
import type { MemberSummary, SessionContext } from "@/shared/domain/types";

/**
 * Cheap counts for the shell (nav badges and the notification popover).
 *
 * Deliberately separate from `listTasks`: the shell renders on every route, so
 * it must not pull the whole task list just to draw a badge.
 */

/**
 * Which attention-worthy condition fired, and how many rows it covers.
 *
 * Deliberately not a sentence: the wording and the link live in the header,
 * which can re-render in a different language without asking the server for
 * anything. A `title` string built here would be stuck in whatever language
 * this request happened to use.
 */
export type ShellAlert = {
  id: ShellAlertId;
  count: number;
  /** Where the alert leads, when that depends on the rows rather than the kind. */
  href?: string;
};

export type ShellAlertId =
  | "overdue"
  | "today"
  | "review"
  | "unclear"
  | "transcripts"
  | "processReview"
  | "processChanges";

export type ShellData = {
  counts: { pendingReview: number; myOpen: number; theirOpen: number };
  alerts: ShellAlert[];
  counterpart: MemberSummary | null;
};

export async function getShellData(
  session: SessionContext,
  now: Date,
): Promise<ShellData> {
  const workspaceId = session.workspace.id;

  const counterpart =
    session.workspace.members.find((m) => m.id !== session.member.id) ?? null;

  const me = session.member.id;
  // "Reviewed by me" follows the same rule the gates do: the task's own PM
  // reviewer, or the section's when the task names none.
  const iAmPm = [
    { pmReviewerMemberId: me },
    { pmReviewerMemberId: null, space: { pmReviewerMemberId: me } },
  ];
  const processTask = { id: true, spaceId: true } as const;

  const [
    pendingReview,
    myOpen,
    theirOpen,
    overdue,
    dueToday,
    needsReview,
    awaiting,
    awaitingMyApproval,
    sentBackToMe,
  ] = await Promise.all([
      db.taskProposal.count({ where: { status: "PENDING", meeting: { workspaceId } } }),
      db.task.count({
        where: { workspaceId, ownerMemberId: session.member.id, status: { not: "COMPLETED" } },
      }),
      counterpart
        ? db.task.count({
            where: { workspaceId, ownerMemberId: counterpart.id, status: { not: "COMPLETED" } },
          })
        : Promise.resolve(0),
      db.task.count({
        where: {
          workspaceId,
          ownerMemberId: session.member.id,
          status: { not: "COMPLETED" },
          dueDate: { lt: startOfToday(now) },
        },
      }),
      db.task.count({
        where: {
          workspaceId,
          ownerMemberId: session.member.id,
          status: { not: "COMPLETED" },
          dueDate: { gte: startOfToday(now), lt: endOfToday(now) },
        },
      }),
      db.task.count({ where: { workspaceId, needsReview: true, status: { not: "COMPLETED" } } }),
      db.meeting.count({
        where: { workspaceId, status: { in: ["AWAITING_TRANSCRIPT", "FAILED"] } },
      }),
      // Processes standing at a gate this person holds. This is what "moving
      // a task into review notifies the reviewer" means here: it is derived
      // from where the task stands, so it cannot be missed, dismissed or left
      // stale — it is there until the gate is opened.
      db.task.findMany({
        where: {
          workspaceId,
          space: { isProcess: true },
          OR: [
            {
              status: { in: [STAGE_STATUS.FLOW_REVIEW, STAGE_STATUS.PM_REVIEW] },
              OR: iAmPm,
            },
            { status: STAGE_STATUS.CEO_REVIEW, space: { isProcess: true, ceoMemberId: me } },
          ],
        },
        select: processTask,
        take: 50,
      }),
      // And the other direction: a process of mine a reviewer has handed back
      // to be built. The flow approval is what tells a hand-back from a draft
      // that was never sent.
      db.task.findMany({
        where: {
          workspaceId,
          space: { isProcess: true },
          status: STAGE_STATUS.BUILDING,
          flowApprovedAt: { not: null },
          OR: [{ ownerMemberId: me }, { ownerMemberId: null, creatorMemberId: me }],
        },
        select: processTask,
        take: 50,
      }),
    ]);

  const alerts: ShellAlert[] = [];

  if (overdue > 0) alerts.push({ id: "overdue", count: overdue });
  if (dueToday > 0) alerts.push({ id: "today", count: dueToday });
  if (pendingReview > 0) alerts.push({ id: "review", count: pendingReview });
  if (needsReview > 0) alerts.push({ id: "unclear", count: needsReview });
  if (awaiting > 0) alerts.push({ id: "transcripts", count: awaiting });
  if (awaitingMyApproval.length > 0) {
    alerts.unshift({
      id: "processReview",
      count: awaitingMyApproval.length,
      href: processHref(awaitingMyApproval),
    });
  }
  if (sentBackToMe.length > 0) {
    alerts.push({ id: "processChanges", count: sentBackToMe.length, href: processHref(sentBackToMe) });
  }

  return {
    counts: { pendingReview, myOpen, theirOpen },
    alerts,
    counterpart,
  };
}

/** One task opens straight onto it; several open the section they are in. */
function processHref(tasks: { id: string; spaceId: string | null }[]): string {
  const [first] = tasks;
  if (tasks.length === 1 && first) return `/all-tasks?task=${encodeURIComponent(first.id)}`;
  return first?.spaceId ? `/spaces/${first.spaceId}` : "/all-tasks";
}

function startOfToday(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfToday(now: Date): Date {
  const d = startOfToday(now);
  d.setDate(d.getDate() + 1);
  return d;
}
