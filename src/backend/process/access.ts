import { db } from "@/backend/db";
import type { TranslationKey, Vars } from "@/shared/i18n";
import { parseFlowchartDocument, type FlowchartDocument } from "@/shared/domain/flowchart";
import {
  processRole,
  stageOf,
  type ProcessParties,
  type ProcessRole,
  type ProcessStage,
  type ScreenshotKind,
  type StepActor,
} from "@/shared/domain/process";

/**
 * Who may touch a process, checked on the server.
 *
 * Everyone in a workspace can open any task, and for ordinary tasks everyone
 * can change one too. A process is different on purpose: its goal, flow, steps
 * and screenshots are what gets reviewed, so they belong to the person
 * building it and the PM reviewing it. Everybody else reads and comments.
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
  goal: true,
  flowchartId: true,
  ownerMemberId: true,
  creatorMemberId: true,
  pmReviewerMemberId: true,
  flowApprovedAt: true,
  pmApprovedAt: true,
  ceoApprovedAt: true,
  knowledgeDocId: true,
  space: {
    select: { id: true, name: true, isProcess: true, pmReviewerMemberId: true, ceoMemberId: true },
  },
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
  space: {
    id: string;
    name: string;
    isProcess: boolean;
    pmReviewerMemberId: string | null;
    ceoMemberId: string | null;
  } | null;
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
  /** True while the task is filed in a process section. */
  isProcess: boolean;
  /** Where it stands, or null when its status is not a process stage. */
  stage: ProcessStage | null;
  parties: ProcessParties;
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

  const isProcess = row.space?.isProcess ?? false;
  return {
    ...row,
    flowchart: row.flowchart
      ? { ...row.flowchart, document: parseFlowchartDocument(row.flowchart.document) }
      : null,
    isProcess,
    stage: isProcess ? stageOf(row.status) : null,
    parties: {
      ownerId: row.ownerMemberId,
      creatorId: row.creatorMemberId,
      pmReviewerId: row.pmReviewerMemberId ?? row.space?.pmReviewerMemberId ?? null,
      ceoId: row.space?.ceoMemberId ?? null,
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
