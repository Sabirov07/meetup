import { z } from "zod";
import {
  EDGE_LABEL_MAX,
  FLOW_NODE_KINDS,
  LABEL_MAX,
  NODE_SIZE,
  flowchartDocumentSchema,
  snapToGrid,
  type FlowEdge,
  type FlowNode,
  type FlowchartDocument,
} from "./flowchart";

/**
 * Building a flowchart from boxes and arrows, without anyone placing a box.
 *
 * Whoever writes a chart down — Claude over the connector, or the app turning
 * a task's steps into a flow — thinks in steps and connections, not pixels.
 * This takes the boxes and arrows and places them: a layered layout, the
 * shape a person draws by hand, with each step after the one before and the
 * branches of a decision side by side. Coordinates can still be passed when a
 * caller wants a box somewhere in particular.
 *
 * Top to bottom is how a chart is drawn on its own canvas. Left to right is
 * for a flow shown inside a task, where the page is wide and short.
 */

export type FlowDirection = "down" | "right";

const ROW_GAP = 132;
const COL_GAP = 216;
const MARGIN = 40;
/** The tallest box (a decision), so every row's boxes share a centre line. */
const ROW_HEIGHT = Math.max(...Object.values(NODE_SIZE).map((s) => s.h));

export const flowNodeInput = z.object({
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

export const flowEdgeInput = z.object({
  from: z.string().describe("A box's id or exact label."),
  to: z.string().describe("A box's id or exact label."),
  label: z.string().trim().max(EDGE_LABEL_MAX).optional().describe('Word on the arrow, e.g. "yes".'),
});

export type FlowNodeInput = z.infer<typeof flowNodeInput>;
export type FlowEdgeInput = z.infer<typeof flowEdgeInput>;

// ---------------------------------------------------------------------------
// Building a document
// ---------------------------------------------------------------------------

/** A key safe as a node id, unique within the chart. */
export function uniqueFlowId(wanted: string, taken: Set<string>): string {
  const base = wanted.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "box";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
}

export function addFlowNodes(doc: FlowchartDocument, inputs: FlowNodeInput[]): FlowNode[] {
  const taken = new Set(doc.nodes.map((n) => n.id));
  const added = inputs.map((input) => {
    const node: FlowNode = {
      id: uniqueFlowId(input.id ?? input.label, taken),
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
export function findFlowNode(doc: FlowchartDocument, ref: string): FlowNode {
  const q = ref.trim().toLowerCase();
  const node =
    doc.nodes.find((n) => n.id === ref) ??
    doc.nodes.find((n) => n.id.toLowerCase() === q) ??
    doc.nodes.find((n) => n.label.trim().toLowerCase() === q);
  if (!node) throw new Error(`No box "${ref}". Boxes: ${doc.nodes.map((n) => `${n.id} (${n.label})`).join(", ")}.`);
  return node;
}

export function addFlowEdges(doc: FlowchartDocument, inputs: FlowEdgeInput[]) {
  const taken = new Set(doc.edges.map((e) => e.id));
  for (const input of inputs) {
    const from = findFlowNode(doc, input.from).id;
    const to = findFlowNode(doc, input.to).id;
    const existing = doc.edges.find((e) => e.from === from && e.to === to);
    if (existing) {
      if (input.label !== undefined) existing.label = input.label || undefined;
      continue;
    }
    const edge: FlowEdge = { id: uniqueFlowId(`e_${from}_${to}`, taken), from, to };
    if (input.label) edge.label = input.label;
    doc.edges.push(edge);
  }
}

/** Left-to-right spacing: a box and the arrow after it, and one branch above another. */
const RIGHT_COL_GAP = NODE_SIZE.process.w + 44;
const RIGHT_ROW_GAP = ROW_HEIGHT + 28;

/**
 * Layered layout, top to bottom unless asked for left to right.
 *
 * Rows come from the longest path from a starting box, so every arrow points
 * down except the ones that loop back. The order inside a row follows the
 * parents' order (one barycentre pass), which keeps the two branches of a
 * decision under it rather than crossing. Notes are not part of the flow and
 * stack in a column to the right. With `onlyUnplaced`, boxes that already
 * have a position keep it and only new ones are fitted in below their parent.
 */
function layout(doc: FlowchartDocument, onlyUnplaced: boolean, direction: FlowDirection = "down") {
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
    } else if (direction === "right") {
      // The same ranks and slots with the axes swapped: a rank is a column.
      const middle = MARGIN + ((widest - 1) * RIGHT_ROW_GAP) / 2 + ROW_HEIGHT / 2;
      node.x = snapToGrid(MARGIN + rank.get(id)! * RIGHT_COL_GAP + (NODE_SIZE.process.w - size.w) / 2);
      node.y = snapToGrid(middle + slot.get(id)! * RIGHT_ROW_GAP - size.h / 2);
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
export function finishFlow(
  doc: FlowchartDocument,
  relayout: boolean,
  direction: FlowDirection = "down",
): FlowchartDocument {
  const unplaced = doc.nodes.some((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y));
  if (relayout || unplaced) layout(doc, !relayout, direction);
  const parsed = flowchartDocumentSchema.safeParse(doc);
  if (!parsed.success) throw new Error(`That chart cannot be saved: ${parsed.error.issues[0]?.message ?? "invalid"}.`);
  return parsed.data;
}


/**
 * A straight-line flow from a list of steps: one box per step, in order, each
 * pointing at the next. Where a process begins before anyone has drawn it —
 * most are a line with one or two branches, and the branches are easier to
 * add to a line that exists than to an empty sheet.
 *
 * No start or end pill: every box here is a step, so four steps are four
 * boxes and fit across a task page, which is what the flow is for.
 *
 * `nodeIds` comes back in step order, so each step can be tied to its box.
 */
export function linearFlow(
  steps: readonly string[],
  direction: FlowDirection = "right",
): { document: FlowchartDocument; nodeIds: string[] } {
  const doc: FlowchartDocument = { nodes: [], edges: [] };
  const boxes = addFlowNodes(
    doc,
    steps.map((label, index) => ({
      id: `step_${index + 1}`,
      kind: "process" as const,
      label: label.slice(0, LABEL_MAX),
    })),
  );
  addFlowEdges(
    doc,
    boxes.slice(1).map((node, index) => ({ from: boxes[index]!.id, to: node.id })),
  );

  return { document: finishFlow(doc, true, direction), nodeIds: boxes.map((box) => box.id) };
}
