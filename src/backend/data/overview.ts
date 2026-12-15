import "server-only";

import { db } from "@/backend/db";
import { parseFlowchartDocument } from "@/shared/domain/flowchart";
import {
  SIGN_OFF_HOLDER,
  awaitingSignOff,
  stepsWithoutRealScreenshot,
} from "@/shared/domain/process";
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
  | "processReview";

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
  const [
    pendingReview,
    myOpen,
    theirOpen,
    overdue,
    dueToday,
    needsReview,
    awaiting,
    processes,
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
      // Processes whose review this person has a hand in: a sign-off of theirs
      // is still to give. Few enough to read whole, which is what lets the
      // question "is it actually ready for me?" be answered by the same rule
      // the task page uses, instead of an approximation of it in SQL.
      db.task.findMany({
        where: {
          workspaceId,
          ceoApprovedAt: null,
          AND: [
            { OR: [{ isProcess: true }, { space: { isProcess: true } }] },
            {
              OR: [
                { pmReviewerMemberId: me },
                { pmReviewerMemberId: null, workspace: { pmReviewerMemberId: me } },
                { workspace: { ceoMemberId: me } },
              ],
            },
          ],
        },
        select: {
          id: true,
          spaceId: true,
          goal: true,
          pmReviewerMemberId: true,
          flowApprovedAt: true,
          pmApprovedAt: true,
          flowchart: { select: { document: true } },
          workspace: { select: { pmReviewerMemberId: true, ceoMemberId: true } },
          subtasks: { select: { screenshots: { select: { kind: true } } } },
        },
        take: 100,
      }),
    ]);

  const alerts: ShellAlert[] = [];

  if (overdue > 0) alerts.push({ id: "overdue", count: overdue });
  if (dueToday > 0) alerts.push({ id: "today", count: dueToday });
  if (pendingReview > 0) alerts.push({ id: "review", count: pendingReview });
  if (needsReview > 0) alerts.push({ id: "unclear", count: needsReview });
  if (awaiting > 0) alerts.push({ id: "transcripts", count: awaiting });
  // What "the reviewer is told" means here. It is derived from where the
  // review stands, so it cannot be missed, dismissed or left stale: the task
  // is under the bell from the moment it is ready for this person's sign-off
  // until they give it.
  const awaitingMe = processes.filter((task) => {
    const pmId = task.pmReviewerMemberId ?? task.workspace.pmReviewerMemberId;
    const ceoId = task.workspace.ceoMemberId;
    const waiting = awaitingSignOff({
      given: {
        FLOW: task.flowApprovedAt !== null,
        BUILD: task.pmApprovedAt !== null,
        RESULT: false,
      },
      goal: task.goal,
      hasFlow: task.flowchart !== null && parseFlowchartDocument(task.flowchart.document).nodes.length > 0,
      stepCount: task.subtasks.length,
      stepsWithoutReal: stepsWithoutRealScreenshot(task.subtasks).length,
      hasPm: pmId !== null,
      hasCeo: ceoId !== null,
    });
    return waiting !== null && (SIGN_OFF_HOLDER[waiting] === "pm" ? pmId : ceoId) === me;
  });
  if (awaitingMe.length > 0) {
    alerts.unshift({ id: "processReview", count: awaitingMe.length, href: processHref(awaitingMe) });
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
