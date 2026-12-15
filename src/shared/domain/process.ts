import type { FlowchartDocument } from "./flowchart";
import type { TaskStatus } from "./types";

/**
 * A process task: one that holds its goal, its flow, its steps with
 * screenshots and its review on one page.
 *
 * Whether a task is one is decided by where it is filed — `Space.isProcess` —
 * not by anything on the task, so the blocks can be switched on for another
 * section without touching a single row.
 *
 * Such a task does not use the workspace's own statuses. It moves through six
 * stages in a fixed order, and three of the moves are gates only one named
 * person can open:
 *
 *   Draft → Flow review → Building → PM review → CEO review → Done
 *
 * The rules live here, free of any database import, so the drawer can decide
 * which buttons to show from exactly the code the server uses to decide
 * whether to obey them.
 */

export const PROCESS_STAGES = [
  "DRAFT",
  "FLOW_REVIEW",
  "BUILDING",
  "PM_REVIEW",
  "CEO_REVIEW",
  "DONE",
] as const;
export type ProcessStage = (typeof PROCESS_STAGES)[number];

/**
 * What `Task.status` stores for each stage.
 *
 * Done is the workspace's own COMPLETED rather than a sixth key: COMPLETED is
 * the one status the rest of the app understands — it hides work from open
 * lists, stamps `completedAt`, stops a task counting as overdue — and a
 * finished process is finished in all of those senses.
 */
export const STAGE_STATUS: Record<ProcessStage, TaskStatus> = {
  DRAFT: "PROCESS_DRAFT",
  FLOW_REVIEW: "PROCESS_FLOW_REVIEW",
  BUILDING: "PROCESS_BUILDING",
  PM_REVIEW: "PROCESS_PM_REVIEW",
  CEO_REVIEW: "PROCESS_CEO_REVIEW",
  DONE: "COMPLETED",
};

/** The status keys of a process, in the order its board shows them. */
export const PROCESS_STATUS_ORDER: TaskStatus[] = PROCESS_STAGES.map((stage) => STAGE_STATUS[stage]);

export const PROCESS_STATUS_PREFIX = "PROCESS_";

/** True for the five keys only a process task may carry. COMPLETED is shared. */
export function isProcessStatus(key: string): boolean {
  return key.startsWith(PROCESS_STATUS_PREFIX);
}

/** The stage a status key stands for, or null for a status of the ordinary flow. */
export function stageOf(status: TaskStatus): ProcessStage | null {
  return PROCESS_STAGES.find((stage) => STAGE_STATUS[stage] === status) ?? null;
}

/** The five rows written into a workspace's statuses, with their colours. */
export const PROCESS_STATUS_DEFAULTS: { key: TaskStatus; stage: ProcessStage; tone: string }[] = [
  { key: STAGE_STATUS.DRAFT, stage: "DRAFT", tone: "neutral" },
  { key: STAGE_STATUS.FLOW_REVIEW, stage: "FLOW_REVIEW", tone: "info" },
  { key: STAGE_STATUS.BUILDING, stage: "BUILDING", tone: "accent" },
  { key: STAGE_STATUS.PM_REVIEW, stage: "PM_REVIEW", tone: "warning" },
  { key: STAGE_STATUS.CEO_REVIEW, stage: "CEO_REVIEW", tone: "warning" },
];

/** English names, for the activity feed and the connector. The UI translates. */
export const STAGE_NAME: Record<ProcessStage, string> = {
  DRAFT: "Draft",
  FLOW_REVIEW: "Flow review",
  BUILDING: "Building",
  PM_REVIEW: "PM review",
  CEO_REVIEW: "CEO review",
  DONE: "Done",
};

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/** Who performs a step in the process being described. Matches the Prisma enum. */
export const STEP_ACTORS = ["CLIENT", "SUPPLIER", "ADMIN", "SYSTEM"] as const;
export type StepActor = (typeof STEP_ACTORS)[number];

export const SCREENSHOT_KINDS = ["MOCK", "REAL"] as const;
export type ScreenshotKind = (typeof SCREENSHOT_KINDS)[number];

export const SCREENSHOT_CAPTION_MAX = 200;
export const MAX_SCREENSHOTS_PER_STEP = 12;
export const GOAL_MAX = 1_000;

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

/** The people a process's rules are written about, as member ids. */
export type ProcessParties = {
  ownerId: string | null;
  creatorId: string | null;
  /** The task's PM reviewer, or the section's when the task names none. */
  pmReviewerId: string | null;
  /** The section's CEO reviewer. */
  ceoId: string | null;
};

export type ProcessRole = {
  /** Builds the task: its owner, or whoever created it while it has none. */
  isAuthor: boolean;
  isPm: boolean;
  isCeo: boolean;
  /** May change the goal, the flow, the steps and their screenshots. */
  canEdit: boolean;
};

export function authorIdOf(parties: ProcessParties): string | null {
  return parties.ownerId ?? parties.creatorId;
}

export function processRole(parties: ProcessParties, memberId: string): ProcessRole {
  const authorId = authorIdOf(parties);
  const isAuthor = authorId === memberId;
  const isPm = parties.pmReviewerId === memberId;
  const isCeo = parties.ceoId === memberId;
  return {
    isAuthor,
    isPm,
    isCeo,
    // A process nobody is responsible for yet has to be editable by someone,
    // or it could never be given an author.
    canEdit: isAuthor || isPm || (authorId === null && parties.pmReviewerId === null),
  };
}

/**
 * Every move a process can make.
 *
 * REQUEST_* hand the task to a reviewer and are the author's (or the PM's) to
 * make. APPROVE_* and CHANGES_* belong to the one reviewer whose gate it is.
 * REOPEN is "the flow changed": it sends a process that was already agreed —
 * mid-build, or long since done — back to be agreed again.
 */
export const PROCESS_ACTIONS = [
  "REQUEST_FLOW",
  "APPROVE_FLOW",
  "REQUEST_PM",
  "APPROVE_PM",
  "CHANGES_PM",
  "REQUEST_CEO",
  "APPROVE_CEO",
  "CHANGES_CEO",
  "REOPEN",
] as const;
export type ProcessAction = (typeof PROCESS_ACTIONS)[number];

export const ACTION_TARGET: Record<ProcessAction, ProcessStage> = {
  REQUEST_FLOW: "FLOW_REVIEW",
  APPROVE_FLOW: "BUILDING",
  REQUEST_PM: "PM_REVIEW",
  APPROVE_PM: "CEO_REVIEW",
  CHANGES_PM: "BUILDING",
  REQUEST_CEO: "CEO_REVIEW",
  APPROVE_CEO: "DONE",
  CHANGES_CEO: "BUILDING",
  REOPEN: "FLOW_REVIEW",
};

/** The stages each move may start from. */
const ACTION_FROM: Record<ProcessAction, ProcessStage[]> = {
  REQUEST_FLOW: ["DRAFT"],
  APPROVE_FLOW: ["FLOW_REVIEW"],
  REQUEST_PM: ["BUILDING"],
  APPROVE_PM: ["PM_REVIEW"],
  CHANGES_PM: ["PM_REVIEW"],
  REQUEST_CEO: ["BUILDING"],
  APPROVE_CEO: ["CEO_REVIEW"],
  CHANGES_CEO: ["CEO_REVIEW"],
  REOPEN: ["BUILDING", "PM_REVIEW", "CEO_REVIEW", "DONE"],
};

/** Sending work back is a decision someone else has to act on, so it is explained. */
export function actionNeedsComment(action: ProcessAction): boolean {
  return action === "CHANGES_CEO";
}

export function actionTakesComment(action: ProcessAction): boolean {
  return action === "CHANGES_CEO" || action === "CHANGES_PM";
}

/**
 * The moves open to one person on a task as it stands.
 *
 * `pmApproved` is what makes REQUEST_CEO exist: when the CEO sends a build the
 * PM already approved back for changes, the fix returns straight to the CEO
 * rather than through a PM who has nothing new to say. A build the PM has not
 * approved — or one whose flow changed — has no such shortcut.
 */
export function availableActions(
  stage: ProcessStage,
  role: ProcessRole,
  state: { pmApproved: boolean },
): ProcessAction[] {
  return PROCESS_ACTIONS.filter((action) => {
    if (!ACTION_FROM[action].includes(stage)) return false;
    switch (action) {
      case "REQUEST_FLOW":
      case "REQUEST_PM":
      case "REOPEN":
        return role.canEdit;
      case "REQUEST_CEO":
        return role.canEdit && state.pmApproved;
      case "APPROVE_FLOW":
      case "APPROVE_PM":
      case "CHANGES_PM":
        return role.isPm;
      case "APPROVE_CEO":
      case "CHANGES_CEO":
        return role.isCeo;
    }
  });
}

/** True when the move could be made from this stage by someone, whoever asks. */
export function actionFitsStage(action: ProcessAction, stage: ProcessStage): boolean {
  return ACTION_FROM[action].includes(stage);
}

// ---------------------------------------------------------------------------
// What a stage needs before a task may enter it
// ---------------------------------------------------------------------------

type StepForCheck = { screenshots: { kind: ScreenshotKind }[] };

/** Steps with no real screenshot yet — what stands between a build and the CEO. */
export function stepsWithoutRealScreenshot<S extends StepForCheck>(steps: readonly S[]): S[] {
  return steps.filter((step) => !step.screenshots.some((shot) => shot.kind === "REAL"));
}

/**
 * Why a task cannot go to flow review yet, as a list of what is missing.
 * Empty means it can. A review of a flow needs a flow to look at, steps that
 * say what each box means, and a line on what the whole thing is for.
 */
export function flowReviewGaps(task: {
  goal: string | null;
  hasFlow: boolean;
  stepCount: number;
}): ("goal" | "flow" | "steps")[] {
  const gaps: ("goal" | "flow" | "steps")[] = [];
  if (!task.goal?.trim()) gaps.push("goal");
  if (!task.hasFlow) gaps.push("flow");
  if (task.stepCount === 0) gaps.push("steps");
  return gaps;
}

// ---------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------

/**
 * What a flow says, with where its boxes sit left out.
 *
 * Two documents with the same signature describe the same process: tidying a
 * chart or dragging a box aside is not a change anyone has to agree to again,
 * while a new box, a different arrow or a reworded label is.
 */
export function flowSignature(doc: FlowchartDocument): string {
  const nodes = doc.nodes
    .filter((node) => node.kind !== "note")
    .map((node) => `${node.id}\u0001${node.kind}\u0001${node.label.trim()}`)
    .sort();
  const edges = doc.edges
    .map((edge) => `${edge.from}\u0001${edge.to}\u0001${edge.label?.trim() ?? ""}`)
    .sort();
  return `${nodes.join("\u0002")}\u0003${edges.join("\u0002")}`;
}

/** The boxes a step can be tied to: everything but loose notes. */
export function linkableNodes(doc: FlowchartDocument) {
  return doc.nodes.filter((node) => node.kind !== "note");
}

/** The fenced-code language a process page uses to embed its flow. */
export const FLOW_FENCE = "flowchart";

/** What sits inside that fence: the chart, and which step each box is. */
export type FlowSnapshot = {
  document: FlowchartDocument;
  /** Node id → the step drawn on it. */
  steps: Record<string, { number: number; actor: StepActor | null }>;
};
