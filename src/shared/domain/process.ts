import type { FlowchartDocument } from "./flowchart";

/**
 * A process task: one that holds its goal, its flow, its steps with
 * screenshots and its review on one page.
 *
 * Any task can be one, in any section — by its own switch (`Task.isProcess`),
 * or because its whole section is a process section. Being a process changes
 * what the task shows, not how it moves: its status is still one of the
 * workspace's own statuses, set by hand like any other task's.
 *
 * Review sits beside the status rather than in it. It is three sign-offs,
 * given in order, each by one named person:
 *
 *   the flow is agreed (PM) → the build is reviewed (PM) → the result is
 *   approved (CEO)
 *
 * The rules live here, free of any database import, so the task page can
 * decide which buttons to show from exactly the code the server uses to
 * decide whether to obey them.
 */

/**
 * The status keys of an earlier design, in which a process moved through five
 * statuses of its own. They are retired — the migration that removed them
 * moved every task off them — but a key can outlive its meaning in a stale
 * browser tab or an old connector call, so the app still knows one when it
 * sees one and refuses it.
 */
export const RETIRED_PROCESS_STATUS_PREFIX = "PROCESS_";

export function isRetiredProcessStatus(key: string): boolean {
  return key.startsWith(RETIRED_PROCESS_STATUS_PREFIX);
}

/**
 * The ordinary status a retired one stands for, so a task is never shown in a
 * status the workspace no longer has.
 *
 * A row can still be written with one after the migration: by a browser tab
 * left open on the deployment before it, or a connector process started
 * before it. Reading it through this keeps such a task on the board, in the
 * same place the migration would have put it.
 */
export function ordinaryStatus(key: string): string {
  if (!isRetiredProcessStatus(key)) return key;
  return key === "PROCESS_DRAFT" || key === "PROCESS_FLOW_REVIEW" ? "TODO" : "IN_PROGRESS";
}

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
  /** The task's PM reviewer, or the workspace's when the task names none. */
  pmReviewerId: string | null;
  /** The workspace's CEO reviewer. */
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

// ---------------------------------------------------------------------------
// Review: three sign-offs, in order
// ---------------------------------------------------------------------------

export const SIGN_OFFS = ["FLOW", "BUILD", "RESULT"] as const;
export type SignOff = (typeof SIGN_OFFS)[number];

/** Whose sign-off each one is. */
export const SIGN_OFF_HOLDER: Record<SignOff, "pm" | "ceo"> = {
  FLOW: "pm",
  BUILD: "pm",
  RESULT: "ceo",
};

/** English names, for the activity feed and the connector. The UI translates. */
export const SIGN_OFF_NAME: Record<SignOff, string> = {
  FLOW: "flow",
  BUILD: "build",
  RESULT: "result",
};

/** Everything the review rules read about a task. */
export type ReviewState = {
  /** Which sign-offs have been given. */
  given: Record<SignOff, boolean>;
  goal: string | null;
  hasFlow: boolean;
  stepCount: number;
  /** Steps that have no real screenshot yet. */
  stepsWithoutReal: number;
  hasPm: boolean;
  hasCeo: boolean;
};

/**
 * The review state of a task as it is held in memory once read: by the task
 * page, and by the connector. The server's own copy is built from the row, in
 * `loadProcessTask`; the two must agree, which is why this is here and not
 * written out where it is used.
 */
export function reviewStateOf(
  process: {
    goal: string | null;
    flow: { document: FlowchartDocument } | null;
    pmReviewer: unknown;
    ceo: unknown;
    flowApproval: unknown;
    pmApproval: unknown;
    ceoApproval: unknown;
  },
  steps: readonly { screenshots: { kind: ScreenshotKind }[] }[],
): ReviewState {
  return {
    given: {
      FLOW: process.flowApproval !== null,
      BUILD: process.pmApproval !== null,
      RESULT: process.ceoApproval !== null,
    },
    goal: process.goal,
    hasFlow: (process.flow?.document.nodes.length ?? 0) > 0,
    stepCount: steps.length,
    stepsWithoutReal: stepsWithoutRealScreenshot(steps).length,
    hasPm: process.pmReviewer !== null,
    hasCeo: process.ceo !== null,
  };
}

/** The sign-off the review is waiting on now, or null once all three are given. */
export function nextSignOff(state: ReviewState): SignOff | null {
  return SIGN_OFFS.find((signOff) => !state.given[signOff]) ?? null;
}

/** The sign-off given most recently — the only one that can be withdrawn. */
export function latestSignOff(state: ReviewState): SignOff | null {
  return [...SIGN_OFFS].reverse().find((signOff) => state.given[signOff]) ?? null;
}

export type ReviewGap = "goal" | "flow" | "steps" | "realScreenshots" | "pm" | "ceo";

/**
 * What a task still lacks before a sign-off can be given. Empty means the
 * person whose sign-off it is can give it now — and that it is waiting on
 * them, which is what puts it under their bell.
 *
 * A flow cannot be agreed without a flow to look at, steps that say what each
 * box means, and a line on what the whole thing is for. A build cannot be
 * reviewed, or a result approved, on mock screens: by then every step shows
 * what was actually built.
 */
export function signOffGaps(signOff: SignOff, state: ReviewState): ReviewGap[] {
  const gaps: ReviewGap[] = [];
  if (!state.goal?.trim()) gaps.push("goal");
  if (!state.hasFlow) gaps.push("flow");
  if (state.stepCount === 0) gaps.push("steps");
  if (signOff !== "FLOW" && state.stepCount > 0 && state.stepsWithoutReal > 0) {
    gaps.push("realScreenshots");
  }
  if (SIGN_OFF_HOLDER[signOff] === "pm" && !state.hasPm) gaps.push("pm");
  if (SIGN_OFF_HOLDER[signOff] === "ceo" && !state.hasCeo) gaps.push("ceo");
  return gaps;
}

/** True when the next sign-off is ready to be given: the review waits on a person, not on work. */
export function awaitingSignOff(state: ReviewState): SignOff | null {
  const next = nextSignOff(state);
  return next && signOffGaps(next, state).length === 0 ? next : null;
}

/**
 * The moves a review can make: give one of the three sign-offs, or take the
 * latest one back. There is no "send back" — a reviewer who wants changes
 * says so in the discussion, and the sign-off simply stays ungiven.
 */
export const PROCESS_ACTIONS = ["APPROVE_FLOW", "APPROVE_BUILD", "APPROVE_RESULT", "WITHDRAW"] as const;
export type ProcessAction = (typeof PROCESS_ACTIONS)[number];

export const APPROVAL_ACTION: Record<SignOff, ProcessAction> = {
  FLOW: "APPROVE_FLOW",
  BUILD: "APPROVE_BUILD",
  RESULT: "APPROVE_RESULT",
};

export function signOffOf(action: ProcessAction): SignOff | null {
  return SIGN_OFFS.find((signOff) => APPROVAL_ACTION[signOff] === action) ?? null;
}

function holds(role: ProcessRole, signOff: SignOff): boolean {
  return SIGN_OFF_HOLDER[signOff] === "pm" ? role.isPm : role.isCeo;
}

/**
 * The moves open to one person on a task as it stands. Approving is offered
 * to whoever holds the next sign-off, whether or not the task is ready for it
 * — the page then says what is missing, which is more use than no button.
 */
export function availableActions(state: ReviewState, role: ProcessRole): ProcessAction[] {
  const actions: ProcessAction[] = [];
  const next = nextSignOff(state);
  if (next && holds(role, next)) actions.push(APPROVAL_ACTION[next]);
  const latest = latestSignOff(state);
  if (latest && holds(role, latest)) actions.push("WITHDRAW");
  return actions;
}

// ---------------------------------------------------------------------------
// What a step shows
// ---------------------------------------------------------------------------

type StepForCheck = { screenshots: { kind: ScreenshotKind }[] };

/** Steps with no real screenshot yet — what stands between a build and its review. */
export function stepsWithoutRealScreenshot<S extends StepForCheck>(steps: readonly S[]): S[] {
  return steps.filter((step) => !step.screenshots.some((shot) => shot.kind === "REAL"));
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
