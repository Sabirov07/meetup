import { db } from "@/backend/db";
import { notifyOfMessage } from "@/backend/notifications/discussion";
import { mentionsIn } from "@/shared/domain/mentions";
import {
  SIGN_OFF_HOLDER,
  SIGN_OFF_NAME,
  latestSignOff,
  nextSignOff,
  signOffGaps,
  signOffOf,
  type ProcessAction,
  type SignOff,
} from "@/shared/domain/process";
import { ProcessError, loadProcessTask, memberName, roleOn, type ProcessTask } from "./access";
import { publishProcessPage, type PageLabels } from "./publish";

/**
 * Giving, and taking back, a process's sign-offs.
 *
 * Review is three sign-offs in order — the flow agreed, the build reviewed,
 * the result approved — each given by one named person. Every one of them
 * comes through `performProcessAction`, whether it was a button on the task
 * or a call from somewhere else, and it checks three things: that this is the
 * sign-off the review is waiting on, that this person holds it, and that the
 * task has what it needs.
 *
 * None of it touches the task's status. The team moves work between its own
 * statuses by hand, as it always has; a sign-off is a record beside that, not
 * a column the task has to be dragged into.
 *
 * A sign-off is for the version it was given to. When the flow changes, all
 * three are cleared, so a process never wears a tick from something that has
 * since been redrawn. The activity feed keeps the history.
 */

const COMMENT_MAX = 4000;

export type ProcessActionResult = {
  action: ProcessAction;
  /** The sign-off given or withdrawn. */
  signOff: SignOff;
  /** Who the review waits on next, for the caller to say so. */
  waitingOn: { id: string; name: string } | null;
  /** The library page written, when the move was the final approval. */
  knowledgeDocId: string | null;
};

/** The columns each sign-off is recorded in. */
const COLUMNS: Record<SignOff, { by: string; at: string }> = {
  FLOW: { by: "flowApprovedByMemberId", at: "flowApprovedAt" },
  BUILD: { by: "pmApprovedByMemberId", at: "pmApprovedAt" },
  RESULT: { by: "ceoApprovedByMemberId", at: "ceoApprovedAt" },
};

function record(signOff: SignOff, by: string | null, at: Date | null): Record<string, unknown> {
  return { [COLUMNS[signOff].by]: by, [COLUMNS[signOff].at]: at };
}

/** What the feed says for each move. */
function summaryFor(action: ProcessAction, signOff: SignOff, title: string): string {
  if (action === "WITHDRAW") return `withdrew the ${SIGN_OFF_NAME[signOff]} sign-off on “${title}”`;
  switch (signOff) {
    case "FLOW":
      return `agreed the flow of “${title}”`;
    case "BUILD":
      return `reviewed the build of “${title}”`;
    case "RESULT":
      return `approved “${title}”`;
  }
}

/** Refuses the move unless this person holds the sign-off it is about. */
async function assertHolds(task: ProcessTask, signOff: SignOff, memberId: string) {
  const role = roleOn(task, memberId);
  if (SIGN_OFF_HOLDER[signOff] === "pm") {
    if (role.isPm) return;
    const name = await memberName(task.parties.pmReviewerId);
    throw name ? new ProcessError("errors.process.notPm", { name }) : new ProcessError("errors.process.noPm");
  }
  if (role.isCeo) return;
  const name = await memberName(task.parties.ceoId);
  throw name ? new ProcessError("errors.process.notCeo", { name }) : new ProcessError("errors.process.noCeo");
}

/** Refuses a sign-off the task is not ready for, naming the first thing missing. */
function assertReady(task: ProcessTask, signOff: SignOff) {
  const [gap] = signOffGaps(signOff, task.review);
  switch (gap) {
    case undefined:
      return;
    case "goal":
      throw new ProcessError("errors.process.needsGoal");
    case "flow":
      throw new ProcessError("errors.process.needsFlow");
    case "steps":
      throw new ProcessError("errors.process.needsSteps");
    case "realScreenshots":
      throw new ProcessError("errors.process.needsRealScreenshots", {
        count: task.review.stepsWithoutReal,
      });
    case "pm":
      throw new ProcessError("errors.process.noPm");
    case "ceo":
      throw new ProcessError("errors.process.noCeo");
  }
}

/** Who holds the sign-off the review waits on after this move, if anyone does. */
async function nextHolder(task: ProcessTask): Promise<{ id: string; name: string } | null> {
  const next = nextSignOff(task.review);
  if (!next) return null;
  const id = SIGN_OFF_HOLDER[next] === "pm" ? task.parties.pmReviewerId : task.parties.ceoId;
  const name = await memberName(id);
  return id && name ? { id, name } : null;
}

export async function performProcessAction(input: {
  taskId: string;
  /** Omitted by the MCP tools, which address a task by id alone. */
  workspaceId?: string;
  actorMemberId: string;
  action: ProcessAction;
  /** Why a sign-off is being taken back. Posted in the discussion. */
  comment?: string | null;
  /** Needed for the final approval, which writes the library page. */
  pageLabels?: PageLabels;
}): Promise<ProcessActionResult> {
  const task = await loadProcessTask(input.taskId, input.workspaceId);
  if (!task) throw new ProcessError("errors.task.gone");
  if (!task.isProcess) throw new ProcessError("errors.process.notProcess");

  const { action } = input;
  const now = new Date();
  const comment = action === "WITHDRAW" ? (input.comment?.trim() ?? "") : "";
  if (comment.length > COMMENT_MAX) throw new ProcessError("errors.task.noteTooLong");

  let signOff: SignOff;
  if (action === "WITHDRAW") {
    // Only the latest one: taking back an earlier sign-off while a later one
    // stands would leave a result approved on a flow nobody has agreed.
    const latest = latestSignOff(task.review);
    if (!latest) throw new ProcessError("errors.process.nothingToWithdraw");
    await assertHolds(task, latest, input.actorMemberId);
    signOff = latest;
    await db.task.update({ where: { id: task.id }, data: record(signOff, null, null) });
  } else {
    const wanted = signOffOf(action)!;
    // Out of order, or given already by the time the button was pressed.
    if (nextSignOff(task.review) !== wanted) throw new ProcessError("errors.process.wrongStage");
    await assertHolds(task, wanted, input.actorMemberId);
    assertReady(task, wanted);
    if (wanted === "RESULT" && !input.pageLabels) {
      throw new Error("The final approval needs the page labels.");
    }
    signOff = wanted;
    await db.task.update({
      where: { id: task.id },
      data: {
        ...record(signOff, input.actorMemberId, now),
        // A person signed it off: that is a confirmed commitment.
        confirmedByHuman: true,
        needsReview: false,
      },
    });
  }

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

  // Re-read: who it waits on next, and the page, follow from the task as it
  // now stands.
  const after = (await loadProcessTask(task.id, task.workspaceId)) ?? task;
  const waitingOn = await nextHolder(after);

  await db.activityEvent.create({
    data: {
      workspaceId: task.workspaceId,
      actorMemberId: input.actorMemberId,
      type: "TASK_UPDATED",
      summary: summaryFor(action, signOff, task.title),
      taskId: task.id,
      metadata: {
        field: "review",
        process: action,
        signOff,
        waitingOn: waitingOn?.id ?? null,
      },
    },
  });

  let knowledgeDocId: string | null = null;
  if (action === "APPROVE_RESULT") {
    knowledgeDocId = await publishProcessPage({
      task: after,
      actorMemberId: input.actorMemberId,
      labels: input.pageLabels!,
    });
  }

  return { action, signOff, waitingOn, knowledgeDocId };
}

/**
 * Clears a process's sign-offs because its flow changed.
 *
 * Not a move anyone chose: it follows from editing the chart, so it skips the
 * role check — whoever was allowed to change the flow has, and the rule is
 * about what that means for the review. Returns the titles of the tasks whose
 * sign-offs were cleared; a task nobody had signed anything on is left alone.
 */
export async function clearSignOffsForFlowChange(input: {
  taskIds: string[];
  actorMemberId: string;
}): Promise<string[]> {
  const cleared: string[] = [];
  for (const taskId of input.taskIds) {
    const task = await loadProcessTask(taskId);
    if (!task?.isProcess || !latestSignOff(task.review)) continue;

    await db.task.update({
      where: { id: task.id },
      data: { ...record("FLOW", null, null), ...record("BUILD", null, null), ...record("RESULT", null, null) },
    });
    await db.activityEvent.create({
      data: {
        workspaceId: task.workspaceId,
        actorMemberId: input.actorMemberId,
        type: "TASK_UPDATED",
        summary: `changed the flow of “${task.title}”, so its review starts again`,
        taskId: task.id,
        metadata: {
          field: "review",
          process: "FLOW_CHANGED",
          waitingOn: task.parties.pmReviewerId,
        },
      },
    });
    cleared.push(task.title);
  }
  return cleared;
}
