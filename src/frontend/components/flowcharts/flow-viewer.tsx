"use client";

import { NODE_SIZE, type FlowNode, type FlowchartDocument } from "@/shared/domain/flowchart";
import type { StepActor } from "@/shared/domain/process";
import { useT } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
import { NodeLabel, ShapeOutline, anchorPoint, nodeCentre } from "./flowchart-shapes";

/**
 * A flowchart to read, not to draw on.
 *
 * The same shapes and arrows as the canvas, with everything that edits taken
 * away: no pan, no zoom, no drag. It sizes itself to the chart, shrinks to the
 * width it is given, and past a point scrolls sideways instead — a flow of
 * eight steps squeezed into a drawer would be eight boxes nobody can read.
 *
 * Inside a process it is also how you get around. A box that has a step
 * carries that step's number and who performs it, and clicking it says so to
 * the page, which opens the step and its screenshots.
 */

/** What a box is, in the process it is drawn for. */
export type FlowStepMark = { number: number; actor: StepActor | null };

const PAD = 20;
/** Never drawn smaller than this fraction of natural size; it scrolls instead. */
const MIN_SCALE = 0.85;

export function FlowViewer({
  doc,
  steps = {},
  selectedNodeId = null,
  onSelectNode,
  className,
}: {
  doc: FlowchartDocument;
  /** Node id → the step drawn on it. */
  steps?: Record<string, FlowStepMark>;
  selectedNodeId?: string | null;
  /** Called for a box that has a step. Without it, nothing is clickable. */
  onSelectNode?: (nodeId: string) => void;
  className?: string;
}) {
  const t = useT();
  if (doc.nodes.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of doc.nodes) {
    const size = NODE_SIZE[node.kind];
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + size.w);
    maxY = Math.max(maxY, node.y + size.h);
  }
  const width = maxX - minX + PAD * 2;
  // Room under the lowest row for the "who does it" tag that hangs off a box.
  const height = maxY - minY + PAD * 2 + 8;
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));

  return (
    <div className={cn("overflow-x-auto", className)}>
      <svg
        viewBox={`${minX - PAD} ${minY - PAD} ${width} ${height}`}
        role="img"
        aria-label={t("process.flow.viewerLabel")}
        className="mx-auto block h-auto select-none"
        style={{ width: "100%", minWidth: Math.round(width * MIN_SCALE), maxWidth: width }}
      >
        <defs>
          <marker
            id="flow-view-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="8"
            markerHeight="8"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 Z" fill="var(--color-text-muted)" />
          </marker>
        </defs>

        {doc.edges.map((edge) => {
          const from = byId.get(edge.from);
          const to = byId.get(edge.to);
          if (!from || !to) return null;
          return <Arrow key={edge.id} from={from} to={to} label={edge.label} />;
        })}

        {doc.nodes.map((node) => {
          const step = steps[node.id];
          const selected = selectedNodeId === node.id;
          const clickable = Boolean(step && onSelectNode);
          const { w, h } = NODE_SIZE[node.kind];

          return (
            <g
              key={node.id}
              transform={`translate(${node.x} ${node.y})`}
              role={clickable ? "button" : undefined}
              tabIndex={clickable ? 0 : undefined}
              aria-pressed={clickable ? selected : undefined}
              aria-label={
                clickable && step
                  ? t("process.flow.openStep", { number: step.number, label: node.label })
                  : undefined
              }
              onClick={clickable ? () => onSelectNode!(node.id) : undefined}
              onKeyDown={
                clickable
                  ? (event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      onSelectNode!(node.id);
                    }
                  : undefined
              }
              className={cn("outline-none", clickable && "group/box cursor-pointer")}
            >
              <ShapeOutline kind={node.kind} selected={selected} />
              {/* The mark of the open step: a wash of the accent over the box. */}
              {selected && (
                <rect
                  width={w}
                  height={h}
                  rx={node.kind === "start" || node.kind === "end" ? h / 2 : 8}
                  fill="var(--color-accent)"
                  opacity={0.12}
                  pointerEvents="none"
                />
              )}
              {clickable && (
                <rect
                  width={w}
                  height={h}
                  rx={8}
                  fill="var(--color-accent)"
                  className="opacity-0 transition-opacity group-hover/box:opacity-[0.07] group-focus-visible/box:opacity-[0.14]"
                  pointerEvents="none"
                />
              )}
              <NodeLabel node={node} />

              {step && (
                <>
                  <g transform="translate(-7 -7)" pointerEvents="none">
                    <circle
                      cx={9}
                      cy={9}
                      r={9}
                      fill={selected ? "var(--color-accent)" : "var(--color-surface)"}
                      stroke={selected ? "var(--color-accent)" : "var(--color-line-strong)"}
                      strokeWidth={1}
                    />
                    <text
                      x={9}
                      y={9.5}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={10}
                      fontWeight={600}
                      fill={selected ? "#fff" : "var(--color-text-secondary)"}
                    >
                      {step.number}
                    </text>
                  </g>
                  {step.actor && <ActorTag x={w / 2} y={h} label={t(`process.actor.${step.actor}`)} />}
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Who performs the step, hung off the bottom edge so it never crowds the label. */
function ActorTag({ x, y, label }: { x: number; y: number; label: string }) {
  const width = Math.max(40, label.length * 5.6 + 14);
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      <rect
        x={-width / 2}
        y={-8}
        width={width}
        height={16}
        rx={8}
        fill="var(--color-surface)"
        stroke="var(--color-line-strong)"
        strokeWidth={1}
      />
      <text
        textAnchor="middle"
        dominantBaseline="middle"
        y={0.5}
        fontSize={9.5}
        fontWeight={500}
        fill="var(--color-text-muted)"
      >
        {label}
      </text>
    </g>
  );
}

function Arrow({ from, to, label }: { from: FlowNode; to: FlowNode; label?: string }) {
  const start = anchorPoint(from, nodeCentre(to));
  const end = anchorPoint(to, nodeCentre(from));

  // The canvas's own curve, so a chart looks the same read as drawn.
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const vertical = Math.abs(dy) >= Math.abs(dx);
  const c1 = vertical ? { x: start.x, y: start.y + dy / 2 } : { x: start.x + dx / 2, y: start.y };
  const c2 = vertical ? { x: end.x, y: end.y - dy / 2 } : { x: end.x - dx / 2, y: end.y };
  const path = `M${start.x},${start.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${end.x},${end.y}`;
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };

  const text = label?.trim();
  const labelWidth = text ? text.length * 6.5 + 12 : 0;

  return (
    <g pointerEvents="none">
      <path
        d={path}
        fill="none"
        stroke="var(--color-text-muted)"
        strokeWidth={1.5}
        markerEnd="url(#flow-view-arrow)"
      />
      {text && (
        <g transform={`translate(${mid.x} ${mid.y})`}>
          <rect
            x={-labelWidth / 2}
            y={-9}
            width={labelWidth}
            height={18}
            rx={9}
            fill="var(--color-surface)"
            stroke="var(--color-text-muted)"
            strokeWidth={1}
          />
          <text
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={11}
            fontWeight={500}
            fill="var(--color-text-secondary)"
          >
            {text}
          </text>
        </g>
      )}
    </g>
  );
}
