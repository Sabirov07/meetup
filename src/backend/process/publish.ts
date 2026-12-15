import { randomUUID } from "node:crypto";
import { db } from "@/backend/db";
import { attachmentUrl } from "@/shared/doc/attachments";
import { FLOW_FENCE, type FlowSnapshot, type StepActor } from "@/shared/domain/process";
import type { ProcessTask } from "./access";

/**
 * The library page a finished process leaves behind.
 *
 * When the CEO approves a process, what was agreed is written out as a clean
 * page: the goal, the flow, and each step with its real screenshots. A new
 * teammate learns the process there without wading through the comments, the
 * mock screens and the back-and-forth that produced it — those stay in the
 * task.
 *
 * The page is a snapshot, not a view. Its flow is a copy of the chart as it
 * stood and its images are copies owned by the page, so it keeps saying what
 * was approved while the task moves on, and it outlives the task. When the
 * process is changed and approved again the page is rewritten, and what it
 * said before is kept as a version.
 */

/** The page's fixed words, in whatever language the approver reads. */
export type PageLabels = {
  goal: string;
  flow: string;
  steps: string;
  /** The opening line: who approved it, who built it, who reviewed it. */
  intro: string;
  actor: Record<StepActor, string>;
};

/** The label every process page is filed under in the library. */
export const PROCESS_PAGE_LABEL = "process";

/** Markdown eats these in a heading or an alt text; a title may contain any of them. */
function plain(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[[\]]/g, "").trim();
}

export async function publishProcessPage(input: {
  task: ProcessTask;
  actorMemberId: string;
  labels: PageLabels;
}): Promise<string> {
  const { task, actorMemberId, labels } = input;

  const existing = task.knowledgeDocId
    ? await db.knowledgeDoc.findFirst({
        where: { id: task.knowledgeDocId, workspaceId: task.workspaceId },
        select: { id: true, title: true, body: true, updatedAt: true },
      })
    : null;

  return db.$transaction(async (tx) => {
    const docId =
      existing?.id ??
      (
        await tx.knowledgeDoc.create({
          data: {
            workspaceId: task.workspaceId,
            title: task.title,
            labels: [PROCESS_PAGE_LABEL],
            createdByMemberId: actorMemberId,
            updatedByMemberId: actorMemberId,
          },
          select: { id: true },
        })
      ).id;

    if (existing) {
      await tx.knowledgeDocVersion.create({
        data: {
          knowledgeDocId: existing.id,
          title: existing.title,
          body: existing.body,
          publishedAt: existing.updatedAt,
        },
      });
    }

    const lines: string[] = [`> ${labels.intro}`, ""];

    if (task.goal?.trim()) {
      lines.push(`## ${labels.goal}`, "", task.goal.trim(), "");
    }

    if (task.flowchart) {
      const snapshot: FlowSnapshot = { document: task.flowchart.document, steps: {} };
      task.subtasks.forEach((step, index) => {
        if (step.flowNodeId) snapshot.steps[step.flowNodeId] = { number: index + 1, actor: step.actor };
      });
      // One line of JSON, so nothing inside it can close the fence early.
      lines.push(`## ${labels.flow}`, "", `\`\`\`${FLOW_FENCE}`, JSON.stringify(snapshot), "```", "");
    }

    lines.push(`## ${labels.steps}`, "");
    for (const [index, step] of task.subtasks.entries()) {
      const who = step.actor ? ` · ${labels.actor[step.actor]}` : "";
      lines.push(`### ${index + 1}. ${plain(step.title)}${who}`, "");

      for (const shot of step.screenshots.filter((s) => s.kind === "REAL")) {
        // Copied inside the database, so a 5 MB screenshot never makes the
        // round trip through this process just to be written back.
        const copyId = `pg${randomUUID().replace(/-/g, "")}`;
        await tx.$executeRaw`
          INSERT INTO "attachments"
            ("id", "workspaceId", "taskId", "knowledgeDocId", "uploadedByMemberId",
             "filename", "mimeType", "byteSize", "width", "height", "data", "createdAt")
          SELECT ${copyId}, "workspaceId", NULL, ${docId}, "uploadedByMemberId",
                 "filename", "mimeType", "byteSize", "width", "height", "data", NOW()
          FROM "attachments"
          WHERE "id" = ${shot.attachmentId} AND "workspaceId" = ${task.workspaceId}`;
        lines.push(`![${plain(shot.caption ?? "")}](${attachmentUrl(copyId)})`, "");
      }
    }

    await tx.knowledgeDoc.update({
      where: { id: docId },
      data: {
        title: task.title,
        body: lines.join("\n").trimEnd(),
        updatedByMemberId: actorMemberId,
      },
    });
    await tx.task.update({ where: { id: task.id }, data: { knowledgeDocId: docId } });

    await tx.activityEvent.create({
      data: {
        workspaceId: task.workspaceId,
        actorMemberId,
        type: existing ? "KNOWLEDGE_UPDATED" : "KNOWLEDGE_CREATED",
        summary: existing
          ? `updated the library page for “${task.title}”`
          : `saved “${task.title}” to the library`,
        knowledgeDocId: docId,
        taskId: task.id,
      },
    });

    return docId;
    // Generous on purpose: the copies are whole images, and the default five
    // seconds is tuned for a handful of small writes.
  }, { timeout: 30_000, maxWait: 10_000 });
}
