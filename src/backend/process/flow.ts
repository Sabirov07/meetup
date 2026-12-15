import { db } from "@/backend/db";
import { parseFlowchartDocument, type FlowchartDocument } from "@/shared/domain/flowchart";
import { linearFlow } from "@/shared/domain/flow-layout";
import { flowSignature } from "@/shared/domain/process";
import { ProcessError, assertCanEdit, loadProcessTask, type ProcessTask } from "./access";
import { reopenForFlowChange } from "./gates";

/**
 * A process's flow is an ordinary flowchart that a task points at.
 *
 * That keeps one canvas and one set of tools for drawing, but it means a
 * chart can be changed from places that know nothing about the task — the
 * flowchart editor, `edit_flowchart` over MCP. So the two rules about a
 * process's flow are enforced here, at the chart, for every one of them:
 * only the author and the PM reviewer may change it, and changing it after it
 * was agreed sends the task back to be agreed again.
 */

/** The process tasks a chart is the flow of. Usually none, or one. */
async function processTasksOn(flowchartId: string): Promise<ProcessTask[]> {
  const rows = await db.task.findMany({
    where: { flowchartId, space: { isProcess: true } },
    select: { id: true },
  });
  const tasks = await Promise.all(rows.map((row) => loadProcessTask(row.id)));
  return tasks.filter((task): task is ProcessTask => task !== null);
}

/** Their ids alone, for a caller about to delete the chart. */
export async function processTaskIdsOn(flowchartId: string): Promise<string[]> {
  const rows = await db.task.findMany({
    where: { flowchartId, space: { isProcess: true } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/** Refuses a change to a chart that is some process's flow, unless this person may edit that process. */
export async function assertCanEditFlow(flowchartId: string, memberId: string): Promise<void> {
  for (const task of await processTasksOn(flowchartId)) {
    try {
      assertCanEdit(task, memberId);
    } catch {
      throw new ProcessError("errors.process.flowLocked", { title: task.title });
    }
  }
}

/**
 * Call after a chart's document is saved. If what the flow says changed — not
 * merely where its boxes sit — every process built on it goes back to flow
 * review. Returns the titles of the tasks that moved.
 */
export async function afterFlowSaved(input: {
  flowchartId: string;
  before: FlowchartDocument;
  after: FlowchartDocument;
  actorMemberId: string;
}): Promise<string[]> {
  if (flowSignature(input.before) === flowSignature(input.after)) return [];
  const tasks = await processTasksOn(input.flowchartId);
  return reopenForFlowChange({
    taskIds: tasks.map((task) => task.id),
    actorMemberId: input.actorMemberId,
  });
}

/**
 * Call when a task is pointed at a different chart, or at none. Swapping the
 * flow is changing it.
 */
export async function afterFlowSwapped(input: {
  taskId: string;
  actorMemberId: string;
}): Promise<string[]> {
  return reopenForFlowChange({ taskIds: [input.taskId], actorMemberId: input.actorMemberId });
}

/**
 * Draws a task's flow from its steps: a box per step, in order, each step
 * tied to its box. The chart is created in the library under
 * the task's title, so it opens on the usual canvas for the branches a
 * straight line cannot say.
 */
export async function drawFlowFromSteps(input: {
  task: ProcessTask;
  actorMemberId: string;
}): Promise<string> {
  const { task } = input;
  if (task.subtasks.length === 0) throw new ProcessError("errors.process.needsSteps");

  const { document, nodeIds } = linearFlow(task.subtasks.map((step) => step.title));

  const chart = await db.flowchart.create({
    data: {
      workspaceId: task.workspaceId,
      title: task.title,
      document,
      createdByMemberId: input.actorMemberId,
      updatedByMemberId: input.actorMemberId,
    },
    select: { id: true },
  });

  await db.$transaction([
    db.task.update({ where: { id: task.id }, data: { flowchartId: chart.id } }),
    ...task.subtasks.map((step, index) =>
      db.subtask.update({ where: { id: step.id }, data: { flowNodeId: nodeIds[index] ?? null } }),
    ),
  ]);

  return chart.id;
}

/** A chart's document as stored, for comparing against what is about to be saved. */
export async function storedFlow(flowchartId: string): Promise<FlowchartDocument | null> {
  const row = await db.flowchart.findUnique({ where: { id: flowchartId }, select: { document: true } });
  return row ? parseFlowchartDocument(row.document) : null;
}
