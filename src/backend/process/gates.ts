import { db } from "@/backend/db";
import { mentionsIn } from "@/shared/domain/mentions";
import { notifyOfMessage } from "@/backend/notifications/discussion";
import {
  ACTION_TARGET,
  STAGE_NAME,
  STAGE_STATUS,
  actionFitsStage,
  actionNeedsComment,
  actionTakesComment,
  flowReviewGaps,
  stepsWithoutRealScreenshot,
  type ProcessAction,
  type ProcessStage,
} from "@/shared/domain/process";
import { ProcessError, loadProcessTask, memberName, roleOn, type ProcessTask } from "./access";
import { publishProcessPage, type PageLabels } from "./publish";

/**
 * Moving a process from one stage to the next.
 *
 * Every move — a request for review, an approval, a send-back — comes through
 * `performProcessAction`, whether it was a button in the drawer or a tool call
 * from Claude. It checks three things in order: that the move exists from
 * where the task stands, that this person is the one allowed to make it, and
 * that the task has what the next stage needs. Only then does the status
 * change, and it changes together with the record of who opened which gate.
 *
 * Approvals are for the version they were given to. Going back a stage clears
 * the approvals ahead of it, so a task can never sit in review wearing a tick
 * from a build that has since been changed. The feed keeps the history.
 */

const COMMENT_MAX = 4000;

export type ProcessActionResult = {
  from: ProcessStage;
  to: ProcessStage;
  /** Members this move hands the task to, for the caller to say so. */
  notified: { id: string; name: string }[];
  /** The library page written, when the move was the final approval. */
  knowledgeDocId: string | null;
};

/** What the feed says for each move. */
function summaryFor(action: ProcessAction, title: string, from: ProcessStage): string {
  switch (action) {
    case "REQUEST_FLOW":
      return `sent “${title}” to flow review`;
    case "APPROVE_FLOW":
      return `approved the flow of “${title}”`;
    case "REQUEST_PM":
      return `sent “${title}” to PM review`;
    case "APPROVE_PM":
      return `approved the build of “${title}” and sent it to CEO review`;
    case "CHANGES_PM":
      return `asked for changes to “${title}”`;
    case "REQUEST_CEO":
      return `sent “${title}” back to CEO review`;
    case "APPROVE_CEO":
      return `approved “${title}”`;
    case "CHANGES_CEO":
      return `sent “${title}” back to building`;
    case "REOPEN":
      return from === "DONE"
        ? `reopened “${title}”: its flow is back in review`
        : `sent “${title}” back to flow review`;
  }
}

async function named(ids: (string | null)[]): Promise<{ id: string; name: string }[]> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return [];
  const rows = await db.workspaceMember.findMany({
    where: { id: { in: wanted } },
    select: { id: true, user: { select: { name: true } } },
  });
  return rows.map((row) => ({ id: row.id, name: row.user.name }));
}

/** Refuses the move unless this person holds the gate it goes through. */
async function assertMayAct(task: ProcessTask, action: ProcessAction, memberId: string) {
  const role = roleOn(task, memberId);

  switch (action) {
    case "REQUEST_FLOW":
    case "REQUEST_PM":
    case "REQUEST_CEO":
    case "REOPEN":
      if (!role.canEdit) throw new ProcessError("errors.process.notAuthor");
      return;
    case "APPROVE_FLOW":
    case "APPROVE_PM":
    case "CHANGES_PM": {
      if (role.isPm) return;
      const name = await memberName(task.parties.pmReviewerId);
      throw name
        ? new ProcessError("errors.process.notPm", { name })
        : new ProcessError("errors.process.noPm");
    }
    case "APPROVE_CEO":
    case "CHANGES_CEO": {
      if (role.isCeo) return;
      const name = await memberName(task.parties.ceoId);
      throw name
        ? new ProcessError("errors.process.notCeo", { name })
        : new ProcessError("errors.process.noCeo");
    }
  }
}

/** Refuses the move unless the task has what the stage it is entering needs. */
function assertReadyFor(task: ProcessTask, action: ProcessAction) {
  const target = ACTION_TARGET[action];

  if (target === "FLOW_REVIEW") {
    const [gap] = flowReviewGaps({
      goal: task.goal,
      hasFlow: (task.flowchart?.document.nodes.length ?? 0) > 0,
      stepCount: task.subtasks.length,
    });
    if (gap === "goal") throw new ProcessError("errors.process.needsGoal");
    if (gap === "flow") throw new ProcessError("errors.process.needsFlow");
    if (gap === "steps") throw new ProcessError("errors.process.needsSteps");
    // Somebody has to be there to agree to it.
    if (!task.parties.pmReviewerId) throw new ProcessError("errors.process.noPm");
  }

  if (target === "PM_REVIEW" && !task.parties.pmReviewerId) {
    throw new ProcessError("errors.process.noPm");
  }

  if (target === "CEO_REVIEW") {
    if (!task.parties.ceoId) throw new ProcessError("errors.process.noCeo");
    // A mock shows what was meant; the CEO is shown what was built.
    if (task.subtasks.length === 0) throw new ProcessError("errors.process.needsSteps");
    const missing = stepsWithoutRealScreenshot(task.subtasks).length;
    if (missing > 0) throw new ProcessError("errors.process.needsRealScreenshots", { count: missing });
    if (action === "REQUEST_CEO" && !task.pmApprovedAt) {
      throw new ProcessError("errors.process.needsPmApproval");
    }
  }
}

/** The columns a move writes, beyond the status itself. */
function approvalChanges(action: ProcessAction, memberId: string, now: Date): Record<string, unknown> {
  const none = { by: null, at: null };
  const flow = (v: { by: string | null; at: Date | null }) => ({
    flowApprovedByMemberId: v.by,
    flowApprovedAt: v.at,
  });
  const pm = (v: { by: string | null; at: Date | null }) => ({
    pmApprovedByMemberId: v.by,
    pmApprovedAt: v.at,
  });
  const ceo = (v: { by: string | null; at: Date | null }) => ({
    ceoApprovedByMemberId: v.by,
    ceoApprovedAt: v.at,
  });
  const mine = { by: memberId, at: now };

  switch (action) {
    // Back to agreeing the flow: nothing given after that point still stands.
    case "REQUEST_FLOW":
    case "REOPEN":
      return { ...flow(none), ...pm(none), ...ceo(none) };
    case "APPROVE_FLOW":
      return flow(mine);
    // A new build for the PM to look at.
    case "REQUEST_PM":
    case "CHANGES_PM":
      return { ...pm(none), ...ceo(none) };
    case "APPROVE_PM":
      return { ...pm(mine), ...ceo(none) };
    // The PM's approval is kept: see `availableActions` for why.
    case "CHANGES_CEO":
    case "REQUEST_CEO":
      return ceo(none);
    case "APPROVE_CEO":
      return ceo(mine);
  }
}

export async function performProcessAction(input: {
  taskId: string;
  /** Omitted by the MCP tools, which address a task by id alone. */
  workspaceId?: string;
  actorMemberId: string;
  action: ProcessAction;
  comment?: string | null;
  /** Needed for the final approval, which writes the library page. */
  pageLabels?: PageLabels;
}): Promise<ProcessActionResult> {
  const task = await loadProcessTask(input.taskId, input.workspaceId);
  if (!task) throw new ProcessError("errors.task.gone");
  if (!task.isProcess) throw new ProcessError("errors.process.notProcess");

  // A task dropped into a process section with a status from the ordinary
  // flow is a draft that has not been told so yet.
  const from = task.stage ?? "DRAFT";
  const { action } = input;
  if (!actionFitsStage(action, from)) throw new ProcessError("errors.process.wrongStage");

  await assertMayAct(task, action, input.actorMemberId);
  assertReadyFor(task, action);

  const comment = actionTakesComment(action) ? (input.comment?.trim() ?? "") : "";
  if (actionNeedsComment(action) && !comment) throw new ProcessError("errors.process.commentRequired");
  if (comment.length > COMMENT_MAX) throw new ProcessError("errors.task.noteTooLong");
  if (action === "APPROVE_CEO" && !input.pageLabels) {
    throw new Error("The final approval needs the page labels.");
  }

  const to = ACTION_TARGET[action];
  const now = new Date();

  await db.task.update({
    where: { id: task.id },
    data: {
      status: STAGE_STATUS[to],
      completedAt: to === "DONE" ? now : null,
      ...approvalChanges(action, input.actorMemberId, now),
      // A person moved it through a gate: that is a confirmed commitment.
      confirmedByHuman: true,
      needsReview: false,
    },
  });

  // Who the task now waits on. A send-back waits on whoever builds it.
  const notified = await named(
    to === "FLOW_REVIEW" || to === "PM_REVIEW"
      ? [task.parties.pmReviewerId]
      : to === "CEO_REVIEW"
        ? [task.parties.ceoId]
        : to === "BUILDING" || to === "DONE"
          ? [task.ownerMemberId ?? task.creatorMemberId]
          : [],
  ).then((people) => people.filter((person) => person.id !== input.actorMemberId));

  if (comment) {
    const roster = await db.workspaceMember.findMany({
      where: { workspaceId: task.workspaceId },
      select: { id: true, user: { select: { name: true } } },
    });
    const { memberIds } = mentionsIn(
      comment,
      roster.map((m) => ({ id: m.id, name: m.user.name })),
    );
    const posted = await db.taskComment.create({
      data: {
        taskId: task.id,
        authorMemberId: input.actorMemberId,
        kind: "MESSAGE",
        body: comment,
        mentionedMemberIds: memberIds,
      },
      select: { id: true },
    });
    await notifyOfMessage({
      taskId: task.id,
      commentId: posted.id,
      authorMemberId: input.actorMemberId,
      mentionedMemberIds: memberIds,
    });
  }

  await db.activityEvent.create({
    data: {
      workspaceId: task.workspaceId,
      actorMemberId: input.actorMemberId,
      type: to === "DONE" ? "TASK_COMPLETED" : from === "DONE" ? "TASK_REOPENED" : "TASK_STATUS_CHANGED",
      summary: summaryFor(action, task.title, from),
      taskId: task.id,
      metadata: {
        field: "status",
        from: STAGE_STATUS[from],
        to: STAGE_STATUS[to],
        process: action,
        notified: notified.map((person) => person.id),
      },
    },
  });

  let knowledgeDocId: string | null = null;
  if (action === "APPROVE_CEO") {
    // Re-read: the page is written from the task as approved, status and all.
    const approved = await loadProcessTask(task.id, task.workspaceId);
    if (approved) {
      knowledgeDocId = await publishProcessPage({
        task: approved,
        actorMemberId: input.actorMemberId,
        labels: input.pageLabels!,
      });
    }
  }

  return { from, to, notified, knowledgeDocId };
}

/**
 * Sends agreed work back to flow review because its flow changed.
 *
 * Not a move anyone chose: it follows from editing the chart, so it skips the
 * role check — whoever was allowed to change the flow has, and the rule is
 * about what that means for the task. Returns the titles it reopened.
 */
export async function reopenForFlowChange(input: {
  taskIds: string[];
  actorMemberId: string;
}): Promise<string[]> {
  const reopened: string[] = [];
  for (const taskId of input.taskIds) {
    const task = await loadProcessTask(taskId);
    if (!task?.isProcess || !task.stage) continue;
    if (!actionFitsStage("REOPEN", task.stage)) continue;

    await db.task.update({
      where: { id: task.id },
      data: {
        status: STAGE_STATUS.FLOW_REVIEW,
        completedAt: null,
        ...approvalChanges("REOPEN", input.actorMemberId, new Date()),
      },
    });
    await db.activityEvent.create({
      data: {
        workspaceId: task.workspaceId,
        actorMemberId: input.actorMemberId,
        type: task.stage === "DONE" ? "TASK_REOPENED" : "TASK_STATUS_CHANGED",
        summary: `changed the flow of “${task.title}”, so it is back in flow review`,
        taskId: task.id,
        metadata: {
          field: "status",
          from: STAGE_STATUS[task.stage],
          to: STAGE_STATUS.FLOW_REVIEW,
          process: "REOPEN",
          notified: task.parties.pmReviewerId ? [task.parties.pmReviewerId] : [],
        },
      },
    });
    reopened.push(task.title);
  }
  return reopened;
}

export { STAGE_NAME };
