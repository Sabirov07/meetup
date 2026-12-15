import { db } from "@/backend/db";
import type { TranslationKey, Vars } from "@/shared/i18n";
import { parseFlowchartDocument, type FlowchartDocument } from "@/shared/domain/flowchart";
import {
  processRole,
  stepsWithoutRealScreenshot,
  type ProcessParties,
  type ProcessRole,
  type ReviewState,
  type ScreenshotKind,
  type StepActor,
} from "@/shared/domain/process";

/**
 * Who may touch a process, checked on the server.
 *
 * Everyone in a workspace can open any task, and for ordinary tasks everyone
 * can change one too. A process is different on purpose: its goal, flow, steps
 * and screenshots are what gets reviewed, so they belong to the person
 * building it and the PM reviewing it. Everybody else reads and comments —
 * and can still move it between statuses, which is not part of what is
 * reviewed.
 *
 * The app's actions and the MCP tools both come through here, so the
 * connector cannot do as the configured member what that member could not do
 * in the app.
 */

/**
 * A rule said no. Carries a translation key rather than a sentence: the app
 * answers in the language of the request, the connector in English, and this
 * module knows neither.
 */
export class ProcessError extends Error {
  constructor(
    readonly key: TranslationKey,
    readonly vars?: Vars,
  ) {
    super(key);
    this.name = "ProcessError";
  }
}

const processTaskSelect = {
  id: true,
  workspaceId: true,
  title: true,
  status: true,
  isProcess: true,
  workspace: { select: { pmReviewerMemberId: true, ceoMemberId: true } },
  goal: true,
  flowchartId: true,
  ownerMemberId: true,
  creatorMemberId: true,
  pmReviewerMemberId: true,
  flowApprovedAt: true,
  pmApprovedAt: true,
  ceoApprovedAt: true,
  knowledgeDocId: true,
  space: { select: { id: true, name: true, isProcess: true } },
  flowchart: { select: { id: true, title: true, document: true } },
  subtasks: {
    select: {
      id: true,
      title: true,
      actor: true,
      flowNodeId: true,
      position: true,
      screenshots: {
        select: { id: true, kind: true, caption: true, position: true, attachmentId: true },
        orderBy: { position: "asc" },
      },
    },
    orderBy: { position: "asc" },
  },
} as const;

export type ProcessTask = {
  id: string;
  workspaceId: string;
  title: string;
  status: string;
  goal: string | null;
  flowchartId: string | null;
  ownerMemberId: string | null;
  creatorMemberId: string | null;
  pmReviewerMemberId: string | null;
  flowApprovedAt: Date | null;
  pmApprovedAt: Date | null;
  ceoApprovedAt: Date | null;
  knowledgeDocId: string | null;
  space: { id: string; name: string; isProcess: boolean } | null;
  flowchart: { id: string; title: string; document: FlowchartDocument } | null;
  subtasks: {
    id: string;
    title: string;
    actor: StepActor | null;
    flowNodeId: string | null;
    position: number;
    screenshots: {
      id: string;
      kind: ScreenshotKind;
      caption: string | null;
      position: number;
      attachmentId: string;
    }[];
  }[];
  /** True when the task is a process, by its own switch or its section's. */
  isProcess: boolean;
  /** The task's own switch, whatever its section says. */
  ownSwitch: boolean;
  parties: ProcessParties;
  /** Where its review stands, as the sign-off rules read it. */
  review: ReviewState;
};

/**
 * One task with everything the process rules read.
 *
 * `workspaceId` is optional because the MCP tools address a task by id alone
 * and learn its workspace from the row; the app always passes the session's.
 */
export async function loadProcessTask(
  taskId: string,
  workspaceId?: string,
): Promise<ProcessTask | null> {
  const row = await db.task.findFirst({
    where: { id: taskId, ...(workspaceId ? { workspaceId } : {}) },
    select: processTaskSelect,
  });
  if (!row) return null;

  const { workspace, ...task } = row;
  const flowchart = task.flowchart
    ? { ...task.flowchart, document: parseFlowchartDocument(task.flowchart.document) }
    : null;
  const parties: ProcessParties = {
    ownerId: task.ownerMemberId,
    creatorId: task.creatorMemberId,
    pmReviewerId: task.pmReviewerMemberId ?? workspace.pmReviewerMemberId,
    ceoId: workspace.ceoMemberId,
  };

  return {
    ...task,
    flowchart,
    isProcess: task.isProcess || (task.space?.isProcess ?? false),
    ownSwitch: task.isProcess,
    parties,
    review: {
      given: {
        FLOW: task.flowApprovedAt !== null,
        BUILD: task.pmApprovedAt !== null,
        RESULT: task.ceoApprovedAt !== null,
      },
      goal: task.goal,
      hasFlow: (flowchart?.document.nodes.length ?? 0) > 0,
      stepCount: task.subtasks.length,
      stepsWithoutReal: stepsWithoutRealScreenshot(task.subtasks).length,
      hasPm: parties.pmReviewerId !== null,
      hasCeo: parties.ceoId !== null,
    },
  };
}

export function roleOn(task: ProcessTask, memberId: string): ProcessRole {
  return processRole(task.parties, memberId);
}

/**
 * Refuses a change to a process's content from anyone but its author and its
 * PM reviewer. A task outside a process section passes untouched: there the
 * old rule holds, and any member may edit.
 */
export function assertCanEdit(task: ProcessTask, memberId: string): void {
  if (!task.isProcess) return;
  if (!roleOn(task, memberId).canEdit) throw new ProcessError("errors.process.editNotAllowed");
}

/** The same check, for a caller that only has the task's id. */
export async function assertCanEditTask(
  taskId: string,
  workspaceId: string | undefined,
  memberId: string,
): Promise<ProcessTask> {
  const task = await loadProcessTask(taskId, workspaceId);
  if (!task) throw new ProcessError("errors.task.gone");
  assertCanEdit(task, memberId);
  return task;
}

/** A member's name, for a sentence that says whose gate it is. */
export async function memberName(memberId: string | null): Promise<string | null> {
  if (!memberId) return null;
  const row = await db.workspaceMember.findUnique({
    where: { id: memberId },
    select: { user: { select: { name: true } } },
  });
  return row?.user.name ?? null;
}
