/**
 * Flowcharts: Claude draws a process as boxes and arrows.
 *
 * Claude thinks in steps and connections, not pixels, so the tools take boxes
 * and arrows and place them here: a top-down layered layout, the same shape a
 * person draws by hand — start at the top, each step under the one before,
 * the branches of a decision side by side. Coordinates can still be passed
 * when a caller wants a box somewhere in particular.
 *
 * Every document is run through `flowchartDocumentSchema` before it is saved,
 * so the canvas only ever reads what it could have drawn itself.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import {
  FLOW_NODE_KINDS,
  LABEL_MAX,
  parseFlowchartDocument,
  starterDocument,
  type FlowchartDocument,
} from "@/shared/domain/flowchart";
import {
  addFlowEdges as addEdges,
  addFlowNodes as addNodes,
  findFlowNode as findNode,
  finishFlow as finish,
  flowEdgeInput as edgeArg,
  flowNodeInput as nodeArg,
} from "@/shared/domain/flow-layout";
import { afterFlowSaved, assertCanEditFlow, processTaskIdsOn } from "@/backend/process/flow";
import { clearSignOffsForFlowChange } from "@/backend/process/gates";
import { actorFor, appPath, json, linkFor, resolveWorkspace, t, workspaceArg } from "../context";

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 1_000;

/** The chart as text, so Claude can read back what it drew. */
function describe(doc: FlowchartDocument) {
  const label = new Map(doc.nodes.map((n) => [n.id, n.label]));
  return {
    boxes: doc.nodes.map((n) => ({ id: n.id, kind: n.kind, label: n.label, x: n.x, y: n.y })),
    arrows: doc.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label ?? null,
      reads: `${label.get(e.from)} →${e.label ? ` [${e.label}]` : ""} ${label.get(e.to)}`,
    })),
  };
}

async function findChart(flowchartId: string) {
  const chart = await db.flowchart.findUnique({
    where: { id: flowchartId },
    select: { id: true, workspaceId: true, title: true, description: true, document: true },
  });
  if (!chart) throw new Error(`No flowchart ${flowchartId}.`);
  return chart;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export function registerFlowchartTools(server: McpServer) {
  server.registerTool(
    "list_flowcharts",
    {
      description: "List the workspace's flowcharts with how many boxes and arrows each has.",
      inputSchema: { workspace: workspaceArg },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const rows = await db.flowchart.findMany({
        where: { workspaceId: ws.id },
        select: {
          id: true,
          title: true,
          description: true,
          document: true,
          updatedAt: true,
          updatedBy: { select: { user: { select: { name: true } } } },
        },
        orderBy: { updatedAt: "desc" },
      });
      return json({
        workspace: ws.name,
        flowcharts: rows.map((r) => {
          const doc = parseFlowchartDocument(r.document);
          return {
            id: r.id,
            title: r.title,
            description: r.description,
            boxes: doc.nodes.length,
            arrows: doc.edges.length,
            updatedAt: r.updatedAt.toISOString().slice(0, 16),
            updatedBy: r.updatedBy?.user.name ?? null,
          };
        }),
      });
    },
  );

  server.registerTool(
    "get_flowchart",
    {
      description: "Read a flowchart: every box (id, kind, label, position) and every arrow, with each arrow written out as text.",
      inputSchema: { flowchartId: z.string() },
    },
    async ({ flowchartId }) => {
      const chart = await findChart(flowchartId);
      return json({
        id: chart.id,
        ...linkFor(appPath.flowchart(chart.id)),
        title: chart.title,
        description: chart.description,
        ...describe(parseFlowchartDocument(chart.document)),
      });
    },
  );

  server.registerTool(
    "create_flowchart",
    {
      description:
        "Draw a new flowchart from boxes and arrows; positions are laid out automatically (top to bottom, decision branches side by side). Typically: one start, process steps, decisions with yes/no arrows, one or more ends. With no boxes, starts from a Start → Step → End skeleton.",
      inputSchema: {
        workspace: workspaceArg,
        title: z.string().trim().min(1).max(TITLE_MAX),
        description: z.string().trim().max(DESCRIPTION_MAX).optional(),
        boxes: z.array(nodeArg).max(300).optional(),
        arrows: z.array(edgeArg).max(600).optional(),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);
      let doc: FlowchartDocument;
      if (args.boxes?.length) {
        doc = { nodes: [], edges: [] };
        addNodes(doc, args.boxes);
        addEdges(doc, args.arrows ?? []);
        doc = finish(doc, args.boxes.every((b) => b.x === undefined && b.y === undefined));
      } else {
        doc = starterDocument({
          start: t("flowcharts.starter.start"),
          step: t("flowcharts.starter.step"),
          end: t("flowcharts.starter.end"),
        });
      }
      const created = await db.flowchart.create({
        data: {
          workspaceId: ws.id,
          title: args.title,
          description: args.description || null,
          document: doc,
          createdByMemberId: actor.id,
          updatedByMemberId: actor.id,
        },
        select: { id: true },
      });
      return json({
        created: true,
        flowchartId: created.id,
        ...linkFor(appPath.flowchart(created.id)),
        title: args.title,
        ...describe(doc),
      });
    },
  );

  server.registerTool(
    "edit_flowchart",
    {
      description:
        "Change a flowchart: rename it, add/relabel/move/remove boxes, add/relabel/remove arrows. Removing a box removes its arrows. New boxes are fitted in under the box they follow; pass relayout: true to tidy the whole chart. Box ids come from get_flowchart. If the chart is the flow of a process task, only that task's assignee or PM reviewer may change it, and changing what it says (not merely where boxes sit) clears the sign-offs already given on that task, so its flow is agreed again — the reply says so.",
      inputSchema: {
        flowchartId: z.string(),
        title: z.string().trim().min(1).max(TITLE_MAX).optional(),
        description: z.string().trim().max(DESCRIPTION_MAX).optional().describe('"" clears it.'),
        addBoxes: z.array(nodeArg).max(300).optional(),
        updateBoxes: z
          .array(
            z.object({
              box: z.string().describe("Id or exact label."),
              label: z.string().trim().max(LABEL_MAX).optional(),
              kind: z.enum(FLOW_NODE_KINDS).optional(),
              x: z.number().min(0).max(20_000).optional(),
              y: z.number().min(0).max(20_000).optional(),
            }),
          )
          .optional(),
        removeBoxes: z.array(z.string()).optional().describe("Ids or exact labels."),
        addArrows: z.array(edgeArg).max(600).optional().describe("Adding an arrow that exists already just relabels it."),
        removeArrows: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
        relayout: z.boolean().optional(),
      },
    },
    async (args) => {
      const chart = await findChart(args.flowchartId);
      const actor = await actorFor(chart.workspaceId);
      const doc = parseFlowchartDocument(chart.document);
      // Kept as it was stored, to tell a changed flow from a tidied one.
      const stored = parseFlowchartDocument(chart.document);
      const touchesDocument = Boolean(
        args.addBoxes?.length ||
          args.updateBoxes?.length ||
          args.removeBoxes?.length ||
          args.addArrows?.length ||
          args.removeArrows?.length ||
          args.relayout,
      );

      for (const ref of args.removeBoxes ?? []) {
        const node = findNode(doc, ref);
        doc.nodes = doc.nodes.filter((n) => n.id !== node.id);
        doc.edges = doc.edges.filter((e) => e.from !== node.id && e.to !== node.id);
      }
      for (const arrow of args.removeArrows ?? []) {
        const from = findNode(doc, arrow.from).id;
        const to = findNode(doc, arrow.to).id;
        doc.edges = doc.edges.filter((e) => !(e.from === from && e.to === to));
      }
      for (const change of args.updateBoxes ?? []) {
        const node = findNode(doc, change.box);
        if (change.label !== undefined) node.label = change.label;
        if (change.kind !== undefined) node.kind = change.kind;
        if (change.x !== undefined) node.x = change.x;
        if (change.y !== undefined) node.y = change.y;
      }
      addNodes(doc, args.addBoxes ?? []);
      addEdges(doc, args.addArrows ?? []);

      const data: Record<string, unknown> = {};
      if (args.title !== undefined) data.title = args.title;
      if (args.description !== undefined) data.description = args.description || null;
      const saved = touchesDocument ? finish(doc, Boolean(args.relayout)) : doc;
      if (touchesDocument) data.document = saved;
      if (Object.keys(data).length === 0) return json({ changed: false, message: "Nothing to change." });
      if (touchesDocument) await assertCanEditFlow(chart.id, actor.id);

      await db.flowchart.update({ where: { id: chart.id }, data: { ...data, updatedByMemberId: actor.id } });
      const signOffsClearedOn = touchesDocument
        ? await afterFlowSaved({ flowchartId: chart.id, before: stored, after: saved, actorMemberId: actor.id })
        : [];
      return json({
        changed: true,
        flowchartId: chart.id,
        ...linkFor(appPath.flowchart(chart.id)),
        title: args.title ?? chart.title,
        ...(signOffsClearedOn.length > 0 ? { signOffsClearedOn } : {}),
        ...describe(saved),
      });
    },
  );

  server.registerTool(
    "delete_flowchart",
    {
      description: "Permanently delete a flowchart. Cannot be undone — confirm the exact chart with the user first.",
      inputSchema: { flowchartId: z.string() },
    },
    async ({ flowchartId }) => {
      const chart = await findChart(flowchartId);
      const actor = await actorFor(chart.workspaceId);
      await assertCanEditFlow(chart.id, actor.id);
      // Deleting a process's flow is changing it: the task goes back to be agreed.
      const taskIds = await processTaskIdsOn(chart.id);
      await db.flowchart.delete({ where: { id: chart.id } });
      const signOffsClearedOn = await clearSignOffsForFlowChange({ taskIds, actorMemberId: actor.id });
      return json({
        deleted: true,
        title: chart.title,
        ...(signOffsClearedOn.length > 0 ? { signOffsClearedOn } : {}),
      });
    },
  );
}
