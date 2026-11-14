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
  EDGE_LABEL_MAX,
  FLOW_NODE_KINDS,
  LABEL_MAX,
  NODE_SIZE,
  flowchartDocumentSchema,
  parseFlowchartDocument,
  snapToGrid,
  starterDocument,
  type FlowEdge,
  type FlowNode,
  type FlowchartDocument,
} from "@/shared/domain/flowchart";
import { actorFor, json, resolveWorkspace, t, workspaceArg } from "../context";

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 1_000;

const ROW_GAP = 132;
const COL_GAP = 216;
const MARGIN = 40;
/** The tallest box (a decision), so every row's boxes share a centre line. */
const ROW_HEIGHT = Math.max(...Object.values(NODE_SIZE).map((s) => s.h));

const nodeArg = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .optional()
    .describe('A short key to point arrows at, e.g. "check_stock". Made from the label if omitted.'),
  kind: z.enum(FLOW_NODE_KINDS).describe("start/end are rounded, decision is a diamond (label its arrows yes/no), io is data in or out, note is a loose comment."),
  label: z.string().trim().max(LABEL_MAX),
  x: z.number().min(0).max(20_000).optional(),
  y: z.number().min(0).max(20_000).optional(),
});

const edgeArg = z.object({
  from: z.string().describe("A box's id or exact label."),
  to: z.string().describe("A box's id or exact label."),
  label: z.string().trim().max(EDGE_LABEL_MAX).optional().describe('Word on the arrow, e.g. "yes".'),
});

type NodeInput = z.infer<typeof nodeArg>;
type EdgeInput = z.infer<typeof edgeArg>;

// ---------------------------------------------------------------------------
// Building a document
// ---------------------------------------------------------------------------

/** A key safe as a node id, unique within the chart. */
function uniqueId(wanted: string, taken: Set<string>): string {
  const base = wanted.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "box";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
}

function addNodes(doc: FlowchartDocument, inputs: NodeInput[]): FlowNode[] {
  const taken = new Set(doc.nodes.map((n) => n.id));
  const added = inputs.map((input) => {
    const node: FlowNode = {
      id: uniqueId(input.id ?? input.label, taken),
      kind: input.kind,
      label: input.label,
      // NaN marks "not placed yet"; layout fills it in before anything is saved.
      x: input.x ?? Number.NaN,
      y: input.y ?? Number.NaN,
    };
    doc.nodes.push(node);
    return node;
  });
  return added;
}

/** Finds a box by id, then by label — Claude naturally says "from Check stock to Ship". */
function findNode(doc: FlowchartDocument, ref: string): FlowNode {
  const q = ref.trim().toLowerCase();
  const node =
    doc.nodes.find((n) => n.id === ref) ??
    doc.nodes.find((n) => n.id.toLowerCase() === q) ??
    doc.nodes.find((n) => n.label.trim().toLowerCase() === q);
  if (!node) throw new Error(`No box "${ref}". Boxes: ${doc.nodes.map((n) => `${n.id} (${n.label})`).join(", ")}.`);
  return node;
}

function addEdges(doc: FlowchartDocument, inputs: EdgeInput[]) {
  const taken = new Set(doc.edges.map((e) => e.id));
  for (const input of inputs) {
    const from = findNode(doc, input.from).id;
    const to = findNode(doc, input.to).id;
    const existing = doc.edges.find((e) => e.from === from && e.to === to);
    if (existing) {
      if (input.label !== undefined) existing.label = input.label || undefined;
      continue;
    }
    const edge: FlowEdge = { id: uniqueId(`e_${from}_${to}`, taken), from, to };
    if (input.label) edge.label = input.label;
    doc.edges.push(edge);
  }
}

/**
 * Top-down layered layout.
 *
 * Rows come from the longest path from a starting box, so every arrow points
 * down except the ones that loop back. The order inside a row follows the
 * parents' order (one barycentre pass), which keeps the two branches of a
 * decision under it rather than crossing. Notes are not part of the flow and
 * stack in a column to the right. With `onlyUnplaced`, boxes that already
 * have a position keep it and only new ones are fitted in below their parent.
 */
function layout(doc: FlowchartDocument, onlyUnplaced: boolean) {
  const flow = doc.nodes.filter((n) => n.kind !== "note");
  const ids = new Set(flow.map((n) => n.id));
  const out = new Map<string, string[]>(flow.map((n) => [n.id, []]));
  for (const e of doc.edges) if (ids.has(e.from) && ids.has(e.to)) out.get(e.from)!.push(e.to);

  // Depth-first from the starts (then anything unreached) to find the arrows that loop back.
  const incoming = new Set(doc.edges.map((e) => e.to));
  const roots = [
    ...flow.filter((n) => n.kind === "start"),
    ...flow.filter((n) => n.kind !== "start" && !incoming.has(n.id)),
    ...flow,
  ];
  const state = new Map<string, "open" | "done">();
  const order: string[] = [];
  const back = new Set<string>();
  const visit = (id: string) => {
    state.set(id, "open");
    order.push(id);
    for (const next of out.get(id)!) {
      if (state.get(next) === "open") back.add(`${id}>${next}`);
      else if (!state.has(next)) visit(next);
    }
    state.set(id, "done");
  };
  for (const root of roots) if (!state.has(root.id)) visit(root.id);

  // Longest path over the forward arrows. `order` is a DFS preorder, so relax until stable.
  const rank = new Map<string, number>(flow.map((n) => [n.id, 0]));
  for (let changed = true, guard = 0; changed && guard < flow.length + 1; guard++) {
    changed = false;
    for (const id of order) {
      for (const next of out.get(id)!) {
        if (back.has(`${id}>${next}`)) continue;
        if (rank.get(next)! < rank.get(id)! + 1) {
          rank.set(next, rank.get(id)! + 1);
          changed = true;
        }
      }
    }
  }

  const rows: string[][] = [];
  for (const id of order) (rows[rank.get(id)!] ??= []).push(id);
  const parents = new Map<string, string[]>();
  for (const e of doc.edges) if (ids.has(e.from) && ids.has(e.to) && !back.has(`${e.from}>${e.to}`)) {
    parents.set(e.to, [...(parents.get(e.to) ?? []), e.from]);
  }
  const slot = new Map<string, number>();
  rows.forEach((row, r) => {
    if (r > 0) {
      const weight = (id: string) => {
        const ps = (parents.get(id) ?? []).map((p) => slot.get(p) ?? 0);
        return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : Number.MAX_SAFE_INTEGER;
      };
      row.sort((a, b) => weight(a) - weight(b));
    }
    row.forEach((id, i) => slot.set(id, i - (row.length - 1) / 2));
  });

  const widest = Math.max(1, ...rows.map((row) => row?.length ?? 0));
  const centre = MARGIN + ((widest - 1) * COL_GAP) / 2 + NODE_SIZE.process.w / 2;
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const placed = (n: FlowNode) => Number.isFinite(n.x) && Number.isFinite(n.y);
  const lowest = () =>
    Math.max(MARGIN, ...doc.nodes.filter(placed).map((n) => n.y + NODE_SIZE[n.kind].h));

  for (const id of order) {
    const node = byId.get(id)!;
    if (onlyUnplaced && placed(node)) continue;
    const size = NODE_SIZE[node.kind];
    const parent = (parents.get(id) ?? []).map((p) => byId.get(p)!).find(placed);
    if (onlyUnplaced && parent) {
      // Fit a new box in under the box it follows, nudged aside if that spot is taken.
      const y = parent.y + NODE_SIZE[parent.kind].h + ROW_GAP - ROW_HEIGHT;
      let x = parent.x + (NODE_SIZE[parent.kind].w - size.w) / 2;
      while (doc.nodes.some((n) => placed(n) && Math.abs(n.x - x) < COL_GAP - 24 && Math.abs(n.y - y) < ROW_GAP - 24)) {
        x += COL_GAP;
      }
      node.x = snapToGrid(x);
      node.y = snapToGrid(y);
    } else if (onlyUnplaced) {
      node.x = snapToGrid(centre - size.w / 2);
      node.y = snapToGrid(lowest() + ROW_GAP - ROW_HEIGHT);
    } else {
      node.x = snapToGrid(centre + slot.get(id)! * COL_GAP - size.w / 2);
      node.y = snapToGrid(MARGIN + rank.get(id)! * ROW_GAP + (ROW_HEIGHT - size.h) / 2);
    }
  }

  // Notes: a column to the right of the flow.
  const right = Math.max(0, ...doc.nodes.filter((n) => n.kind !== "note" && placed(n)).map((n) => n.x + NODE_SIZE[n.kind].w));
  let noteY = MARGIN;
  for (const note of doc.nodes.filter((n) => n.kind === "note")) {
    if (!(onlyUnplaced && placed(note))) {
      note.x = snapToGrid(right + COL_GAP / 2);
      note.y = snapToGrid(noteY);
    }
    noteY = note.y + NODE_SIZE.note.h + 24;
  }
}

/** Places anything unplaced, then validates exactly as the app's save does. */
function finish(doc: FlowchartDocument, relayout: boolean): FlowchartDocument {
  const unplaced = doc.nodes.some((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y));
  if (relayout || unplaced) layout(doc, !relayout);
  const parsed = flowchartDocumentSchema.safeParse(doc);
  if (!parsed.success) throw new Error(`That chart cannot be saved: ${parsed.error.issues[0]?.message ?? "invalid"}.`);
  return parsed.data;
}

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
      return json({ created: true, flowchartId: created.id, title: args.title, ...describe(doc) });
    },
  );

  server.registerTool(
    "edit_flowchart",
    {
      description:
        "Change a flowchart: rename it, add/relabel/move/remove boxes, add/relabel/remove arrows. Removing a box removes its arrows. New boxes are fitted in under the box they follow; pass relayout: true to tidy the whole chart. Box ids come from get_flowchart.",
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

      await db.flowchart.update({ where: { id: chart.id }, data: { ...data, updatedByMemberId: actor.id } });
      return json({ changed: true, flowchartId: chart.id, title: args.title ?? chart.title, ...describe(saved) });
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
      await actorFor(chart.workspaceId);
      await db.flowchart.delete({ where: { id: chart.id } });
      return json({ deleted: true, title: chart.title });
    },
  );
}
