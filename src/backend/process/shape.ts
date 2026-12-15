import { attachmentUrl } from "@/shared/doc/attachments";
import { parseFlowchartDocument } from "@/shared/domain/flowchart";
import type { ScreenshotKind, StepActor } from "@/shared/domain/process";
import type {
  MemberSummary,
  ProcessApproval,
  ProcessView,
  SpaceRef,
  SubtaskRef,
} from "@/shared/domain/types";

/**
 * The process half of a task, as it is read out of the database.
 *
 * The app's readers and the MCP server each have their own task select — the
 * first is `server-only` and leans on the session, the second runs in a plain
 * stdio process — but the process half is the same in both, and it is the
 * part with the most shape to get wrong. So the select fragments and the
 * mappers for it live here, in a module with no Next.js in it, and both
 * import them.
 */

export const memberSelect = {
  id: true,
  role: true,
  jobTitle: true,
  user: { select: { id: true, name: true, email: true, accentToken: true } },
} as const;

export type MemberRow = {
  id: string;
  role: "ADMINISTRATOR" | "MEMBER";
  jobTitle: string | null;
  user: { id: string; name: string; email: string; accentToken: string };
};

/** A task's section, with the two reviewers a process section names. */
export const taskSpaceSelect = {
  id: true,
  name: true,
  colorToken: true,
  isProcess: true,
  pmReviewer: { select: memberSelect },
  ceo: { select: memberSelect },
} as const;

export type TaskSpaceRow = {
  id: string;
  name: string;
  colorToken: string;
  isProcess: boolean;
  pmReviewer: MemberRow | null;
  ceo: MemberRow | null;
};

export const subtaskSelect = {
  id: true,
  title: true,
  done: true,
  position: true,
  actor: true,
  flowNodeId: true,
  assignee: { select: memberSelect },
  screenshots: {
    select: {
      id: true,
      caption: true,
      kind: true,
      position: true,
      attachment: { select: { id: true, filename: true, width: true, height: true } },
    },
    orderBy: { position: "asc" },
  },
} as const;

export type SubtaskRow = {
  id: string;
  title: string;
  done: boolean;
  position: number;
  actor: StepActor | null;
  flowNodeId: string | null;
  assignee: MemberRow | null;
  screenshots: {
    id: string;
    caption: string | null;
    kind: ScreenshotKind;
    position: number;
    attachment: { id: string; filename: string; width: number | null; height: number | null };
  }[];
};

/** Spread into a task select beside the fields every task has. */
export const processFields = {
  goal: true,
  knowledgeDocId: true,
  flowchart: { select: { id: true, title: true, document: true } },
  pmReviewer: { select: memberSelect },
  flowApprovedAt: true,
  flowApprovedBy: { select: memberSelect },
  pmApprovedAt: true,
  pmApprovedBy: { select: memberSelect },
  ceoApprovedAt: true,
  ceoApprovedBy: { select: memberSelect },
} as const;

export type ProcessRow = {
  goal: string | null;
  knowledgeDocId: string | null;
  flowchart: { id: string; title: string; document: unknown } | null;
  pmReviewer: MemberRow | null;
  flowApprovedAt: Date | null;
  flowApprovedBy: MemberRow | null;
  pmApprovedAt: Date | null;
  pmApprovedBy: MemberRow | null;
  ceoApprovedAt: Date | null;
  ceoApprovedBy: MemberRow | null;
};

type ToMember = (row: MemberRow) => MemberSummary;

export function toSpaceRef(row: TaskSpaceRow | null): SpaceRef | null {
  if (!row) return null;
  return { id: row.id, name: row.name, colorToken: row.colorToken, isProcess: row.isProcess };
}

export function toSubtaskRef(row: SubtaskRow, toMember: ToMember): SubtaskRef {
  return {
    id: row.id,
    title: row.title,
    done: row.done,
    position: row.position,
    assignee: row.assignee ? toMember(row.assignee) : null,
    actor: row.actor,
    flowNodeId: row.flowNodeId,
    screenshots: row.screenshots.map((shot) => ({
      id: shot.id,
      url: attachmentUrl(shot.attachment.id),
      caption: shot.caption,
      kind: shot.kind,
      position: shot.position,
      width: shot.attachment.width,
      height: shot.attachment.height,
      filename: shot.attachment.filename,
    })),
  };
}

function approval(at: Date | null, by: MemberRow | null, toMember: ToMember): ProcessApproval | null {
  return at ? { by: by ? toMember(by) : null, at: at.toISOString() } : null;
}

/** True when a task has process content that its section keeps hidden. */
export function isDormantProcess(row: ProcessRow, space: TaskSpaceRow | null): boolean {
  return !space?.isProcess && Boolean(row.goal?.trim() || row.flowchart);
}

/** Null for a task outside a process section: its blocks are hidden there. */
export function toProcessView(
  row: ProcessRow,
  space: TaskSpaceRow | null,
  toMember: ToMember,
): ProcessView | null {
  if (!space?.isProcess) return null;

  const reviewer = row.pmReviewer ?? space.pmReviewer;
  return {
    goal: row.goal,
    flow: row.flowchart
      ? {
          id: row.flowchart.id,
          title: row.flowchart.title,
          document: parseFlowchartDocument(row.flowchart.document),
        }
      : null,
    pmReviewer: reviewer ? toMember(reviewer) : null,
    pmReviewerIsOwn: row.pmReviewer !== null,
    ceo: space.ceo ? toMember(space.ceo) : null,
    flowApproval: approval(row.flowApprovedAt, row.flowApprovedBy, toMember),
    pmApproval: approval(row.pmApprovedAt, row.pmApprovedBy, toMember),
    ceoApproval: approval(row.ceoApprovedAt, row.ceoApprovedBy, toMember),
    knowledgeDocId: row.knowledgeDocId,
  };
}
