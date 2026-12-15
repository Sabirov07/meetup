"use client";

import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronRight,
  ListChecks,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  ShieldCheck,
  Target,
  Trash2,
  Unlink,
  UserPlus,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { toast } from "sonner";
import { fetchFlowcharts } from "@/backend/actions/flowcharts";
import { drawTaskFlow, runProcessAction } from "@/backend/actions/process";
import type { ActionResult } from "@/backend/actions/shared";
import {
  addSubtasks,
  assignSubtask,
  deleteSubtask,
  renameSubtask,
  reorderSubtasks,
  updateStep,
} from "@/backend/actions/subtasks";
import { updateSpace } from "@/backend/actions/spaces";
import { updateTask } from "@/backend/actions/tasks";
import {
  GOAL_MAX,
  PROCESS_STAGES,
  STEP_ACTORS,
  actionNeedsComment,
  actionTakesComment,
  availableActions,
  flowReviewGaps,
  linkableNodes,
  processRole,
  stageOf,
  stepsWithoutRealScreenshot,
  type ProcessAction,
  type ProcessRole,
  type ProcessStage,
  type StepActor,
} from "@/shared/domain/process";
import { parseSubtaskLines } from "@/shared/domain/subtasks";
import type {
  FlowchartSummary,
  MemberSummary,
  ProcessApproval,
  ProcessView,
  SpaceSummary,
  SubtaskRef,
  TaskView,
} from "@/shared/domain/types";
import type { TranslationKey } from "@/shared/i18n";
import { useI18n, useT } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
import { Avatar } from "@/frontend/components/ui/avatar";
import { Badge, Dot } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Tooltip } from "@/frontend/components/ui/feedback";
import { Input, Textarea } from "@/frontend/components/ui/field";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/frontend/components/ui/menu";
import { FlowViewer, type FlowStepMark } from "@/frontend/components/flowcharts/flow-viewer";
import { StepScreenshots } from "./process-screenshots";
import { useTasks } from "./task-store";

/**
 * The process half of the task page: Goal, Flow, Steps with screenshots, and
 * Review.
 *
 * Shown only for a task filed in a process section. It is the same task and
 * the same drawer — the steps here are the task's own checklist, the flow is
 * an ordinary flowchart it points at — with the blocks that turn a list of
 * work into something that can be agreed, built and signed off.
 *
 * What each person can do is decided by `processRole` and `availableActions`,
 * the same functions the server runs before it obeys. A control that is not
 * shown here would also be refused there; hiding it is a courtesy, not the
 * rule.
 */

const NO_ACTOR = "__none__";
const NO_BOX = "__none__";
const UNASSIGNED = "__unassigned__";

export function ProcessBlocks({
  task,
  process,
  onComment,
  onCapturesEscapeChange,
}: {
  task: TaskView;
  process: ProcessView;
  /** Starts a comment about one block, in the task's one discussion. */
  onComment: (about: string) => void;
  /** Tells the drawer that Escape belongs to a field in here, not to it. */
  onCapturesEscapeChange?: (captures: boolean) => void;
}) {
  const { currentMemberId, upsertTask } = useTasks();
  const t = useT();

  const stage = stageOf(task.status) ?? "DRAFT";
  const role = processRole(
    {
      ownerId: task.owner?.id ?? null,
      creatorId: task.creator?.id ?? null,
      pmReviewerId: process.pmReviewer?.id ?? null,
      ceoId: process.ceo?.id ?? null,
    },
    currentMemberId,
  );

  /** The flow box whose step is open, which is also the highlighted step. */
  const [openNode, setOpenNode] = useState<string | null>(null);
  const stepElements = useRef(new Map<string, HTMLElement>());

  /**
   * The flow starts folded. A real process has a dozen boxes, and drawn in
   * full it stands between the goal and the steps for two screens; folded, the
   * page opens on what most visits are for. It is held here rather than in the
   * block because a step can ask for it: "show this step in the flow" has to
   * be able to unfold the thing it is pointing at.
   */
  const [flowOpen, setFlowOpen] = useState(false);
  const flowElement = useRef<HTMLElement>(null);

  function showInFlow(nodeId: string | null) {
    setOpenNode(nodeId);
    if (!nodeId) return;
    setFlowOpen(true);
    // After the paint that unfolds it, or there is nothing yet to scroll to.
    requestAnimationFrame(() =>
      flowElement.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
    );
  }

  const registerStep = useCallback((stepId: string, element: HTMLElement | null) => {
    if (element) stepElements.current.set(stepId, element);
    else stepElements.current.delete(stepId);
  }, []);

  function openBox(nodeId: string) {
    setOpenNode((current) => (current === nodeId ? null : nodeId));
    const step = task.subtasks.find((s) => s.flowNodeId === nodeId);
    if (step) {
      stepElements.current.get(step.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  /** Every write here answers with the whole task; this is what receives it. */
  const apply = useCallback(
    async (pending: Promise<ActionResult<TaskView>>, failure: TranslationKey): Promise<boolean> => {
      const result = await pending;
      if (result.ok) upsertTask(result.data);
      else toast.error(t(failure), { description: result.error });
      return result.ok;
    },
    [upsertTask, t],
  );

  return (
    <div
      className="space-y-3 px-3 py-3.5 sm:px-4"
      // A field in here saves when it is left, so the first Escape leaves the
      // field — keeping what was typed — and only the next one closes the
      // drawer. Without the claim, Escape would unmount it mid-word.
      onFocusCapture={(event) => {
        if (isTextField(event.target)) onCapturesEscapeChange?.(true);
      }}
      onBlurCapture={(event) => {
        if (isTextField(event.target)) onCapturesEscapeChange?.(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && isTextField(event.target)) {
          (event.target as HTMLElement).blur();
        }
      }}
    >
      <GoalBlock task={task} goal={process.goal} canEdit={role.canEdit} apply={apply} onComment={onComment} />

      <FlowBlock
        task={task}
        process={process}
        canEdit={role.canEdit}
        openNode={openNode}
        onOpenBox={openBox}
        open={flowOpen}
        onToggle={() => setFlowOpen((value) => !value)}
        blockRef={flowElement}
        apply={apply}
        onComment={onComment}
      />

      <StepsBlock
        task={task}
        process={process}
        stage={stage}
        canEdit={role.canEdit}
        openNode={openNode}
        onOpenNode={showInFlow}
        registerStep={registerStep}
        apply={apply}
        onComment={onComment}
      />

      <ReviewBlock
        task={task}
        process={process}
        stage={stage}
        role={role}
        apply={apply}
        onComment={onComment}
      />
    </div>
  );
}

function isTextField(target: EventTarget): boolean {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;
}

type Apply = (
  pending: Promise<ActionResult<TaskView>>,
  failure: TranslationKey,
) => Promise<boolean>;

/** One block of the page: a bordered card with a heading and a way to comment on it. */
function Block({
  icon: Icon,
  title,
  aside,
  onComment,
  open,
  onToggle,
  closedNote,
  blockRef,
  children,
}: {
  icon: typeof Target;
  title: string;
  /** Controls that belong to the block as a whole, shown beside its heading. */
  aside?: ReactNode;
  onComment: () => void;
  /**
   * Given together with `onToggle`, the block folds: its heading becomes the
   * control that opens and closes it. Left out, the block is always open.
   */
  open?: boolean;
  onToggle?: () => void;
  /** What a folded block says about what is inside it. */
  closedNote?: string;
  blockRef?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  const t = useT();
  const folds = onToggle !== undefined;
  const shown = !folds || open;
  const heading = (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0 text-text-faint" />
      {title}
    </>
  );

  return (
    <section
      ref={blockRef}
      className="group/block scroll-mt-3 rounded-lg border border-line bg-surface px-3 py-3 sm:px-3.5"
    >
      <div className={cn("flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1", shown && "mb-2")}>
        <h3 className="min-w-0 text-[13px] font-semibold text-text">
          {folds ? (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={open}
              className="-mx-1 flex items-center gap-1.5 rounded px-1 text-left hover:bg-hover"
            >
              <ChevronRight
                className={cn(
                  "h-3.5 w-3.5 shrink-0 text-text-faint transition-transform",
                  open && "rotate-90",
                )}
              />
              {heading}
              {!open && closedNote && (
                <span className="ml-1 truncate text-2xs font-normal text-text-faint">{closedNote}</span>
              )}
            </button>
          ) : (
            <span className="flex items-center gap-1.5">{heading}</span>
          )}
        </h3>
        <div className="ml-auto flex items-center gap-1">
          {aside}
          <Tooltip content={t("process.commentOn", { block: title })}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("process.commentOn", { block: title })}
              onClick={onComment}
              className="opacity-60 transition-opacity hover:opacity-100 focus-visible:opacity-100 group-hover/block:opacity-100"
            >
              <MessageSquare className="h-3 w-3" />
            </Button>
          </Tooltip>
        </div>
      </div>
      {shown && children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Goal
// ---------------------------------------------------------------------------

function GoalBlock({
  task,
  goal,
  canEdit,
  apply,
  onComment,
}: {
  task: TaskView;
  goal: string | null;
  canEdit: boolean;
  apply: Apply;
  onComment: (about: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(goal ?? "");
  const [focused, setFocused] = useState(false);

  // The server's copy replaces the field only while nobody is typing in it: a
  // save that lands after the person has clicked back in must not undo them.
  const [seededFrom, setSeededFrom] = useState(goal);
  if (seededFrom !== goal && !focused) {
    setSeededFrom(goal);
    setDraft(goal ?? "");
  }

  function save() {
    setFocused(false);
    const next = draft.trim();
    if (next === (goal ?? "")) return;
    void apply(updateTask({ id: task.id, goal: next || null }), "detail.saveFailed");
  }

  return (
    <Block icon={Target} title={t("process.goal")} onComment={() => onComment(t("process.goal"))}>
      {canEdit ? (
        <Textarea
          value={draft}
          rows={3}
          maxLength={GOAL_MAX}
          aria-label={t("process.goal")}
          placeholder={t("process.goal.placeholder")}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={save}
          className="min-h-[4.5rem] border-transparent bg-transparent px-0 py-0 hover:bg-hover focus:px-2.5 focus:py-2"
        />
      ) : goal ? (
        <p className="whitespace-pre-wrap text-[13px] leading-6 text-text-secondary">{goal}</p>
      ) : (
        <p className="text-[13px] text-text-faint">{t("process.goal.empty")}</p>
      )}
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------

function FlowBlock({
  task,
  process,
  canEdit,
  openNode,
  onOpenBox,
  open,
  onToggle,
  blockRef,
  apply,
  onComment,
}: {
  task: TaskView;
  process: ProcessView;
  canEdit: boolean;
  openNode: string | null;
  onOpenBox: (nodeId: string) => void;
  open: boolean;
  onToggle: () => void;
  blockRef: Ref<HTMLElement>;
  apply: Apply;
  onComment: (about: string) => void;
}) {
  const t = useT();
  const [drawing, setDrawing] = useState(false);
  const [charts, setCharts] = useState<FlowchartSummary[] | null>(null);
  const flow = process.flow;

  const marks = useMemo(() => {
    const out: Record<string, FlowStepMark> = {};
    task.subtasks.forEach((step, index) => {
      if (step.flowNodeId) out[step.flowNodeId] = { number: index + 1, actor: step.actor };
    });
    return out;
  }, [task.subtasks]);

  const untied = flow ? task.subtasks.filter((step) => !step.flowNodeId).length : 0;

  async function draw() {
    setDrawing(true);
    await apply(drawTaskFlow(task.id), "process.flow.drawFailed");
    setDrawing(false);
  }

  /** The library's charts, fetched the first time the picker is opened. */
  function loadCharts(open: boolean) {
    if (!open || charts) return;
    void fetchFlowcharts().then((result) => setCharts(result.ok ? result.data : []));
  }

  const picker = (
    <Menu onOpenChange={loadCharts}>
      <MenuTrigger asChild>
        <Button variant="ghost" size="xs">
          <Workflow className="h-3 w-3" />
          {t(flow ? "process.flow.swap" : "process.flow.useExisting")}
        </Button>
      </MenuTrigger>
      <MenuContent align="end" className="max-h-72 w-64 overflow-y-auto">
        <MenuLabel>{t("process.flow.pick")}</MenuLabel>
        {charts === null ? (
          <p className="px-2 py-1.5 text-2xs text-text-faint">{t("common.loading")}</p>
        ) : charts.length === 0 ? (
          <p className="px-2 py-1.5 text-2xs text-text-faint">{t("process.flow.noneToPick")}</p>
        ) : (
          charts
            .filter((chart) => chart.id !== flow?.id)
            .map((chart) => (
              <MenuItem
                key={chart.id}
                onSelect={() =>
                  void apply(updateTask({ id: task.id, flowchartId: chart.id }), "detail.saveFailed")
                }
              >
                <span className="min-w-0 flex-1 truncate">{chart.title}</span>
                <span className="shrink-0 text-2xs tabular-nums text-text-faint">{chart.nodes}</span>
              </MenuItem>
            ))
        )}
        {flow && (
          <>
            <MenuSeparator />
            <MenuItem
              destructive
              onSelect={() =>
                void apply(updateTask({ id: task.id, flowchartId: null }), "detail.saveFailed")
              }
            >
              <Unlink className="h-3.5 w-3.5" />
              {t("process.flow.detach")}
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );

  return (
    <Block
      icon={Workflow}
      title={t("process.flow")}
      onComment={() => onComment(t("process.flow"))}
      blockRef={blockRef}
      // Only a flow that exists folds. With none, what the block shows is the
      // invitation to draw one, and hiding that would hide the next step.
      open={flow ? open : undefined}
      onToggle={flow ? onToggle : undefined}
      closedNote={
        flow ? t("process.flow.boxes", { count: linkableNodes(flow.document).length }) : undefined
      }
      aside={
        canEdit && flow ? (
          <>
            {picker}
            <Button variant="ghost" size="xs" asChild>
              {/* The chart is edited on the canvas it was always edited on; the
                  parameter is how that page knows the way back here. */}
              <Link href={`/flowcharts/${flow.id}?task=${encodeURIComponent(task.id)}`}>
                <Pencil className="h-3 w-3" />
                {t("process.flow.edit")}
              </Link>
            </Button>
          </>
        ) : undefined
      }
    >
      {flow ? (
        <>
          <FlowViewer
            doc={flow.document}
            steps={marks}
            selectedNodeId={openNode}
            onSelectNode={onOpenBox}
            className="rounded-md bg-canvas/60 py-1"
          />
          <p className="mt-2 text-2xs text-text-faint">
            {flow.document.nodes.length === 0
              ? t("process.flow.blank")
              : Object.keys(marks).length > 0
                ? t("process.flow.hint")
                : t("process.flow.hintUntied")}
            {untied > 0 && Object.keys(marks).length > 0 && (
              <span className="text-warning"> · {t("process.flow.untied", { count: untied })}</span>
            )}
          </p>
        </>
      ) : (
        <div className="rounded-md border border-dashed border-line-strong px-3 py-4 text-center">
          <p className="text-[13px] text-text-muted">{t("process.flow.empty")}</p>
          {canEdit && (
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
              <Tooltip
                content={
                  task.subtasks.length === 0 ? t("process.flow.drawNeedsSteps") : t("process.flow.drawHint")
                }
              >
                {/* A span, so the tooltip still answers while the button is disabled. */}
                <span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={task.subtasks.length === 0}
                    loading={drawing}
                    loadingLabel={t("process.flow.drawing")}
                    onClick={() => void draw()}
                  >
                    <Workflow className="h-3.5 w-3.5" />
                    {t("process.flow.draw")}
                  </Button>
                </span>
              </Tooltip>
              {picker}
            </div>
          )}
        </div>
      )}
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Steps with screenshots
// ---------------------------------------------------------------------------

function StepsBlock({
  task,
  process,
  stage,
  canEdit,
  openNode,
  onOpenNode,
  registerStep,
  apply,
  onComment,
}: {
  task: TaskView;
  process: ProcessView;
  stage: ProcessStage;
  canEdit: boolean;
  openNode: string | null;
  onOpenNode: (nodeId: string | null) => void;
  registerStep: (stepId: string, element: HTMLElement | null) => void;
  apply: Apply;
  onComment: (about: string) => void;
}) {
  const { members } = useTasks();
  const t = useT();
  const [line, setLine] = useState("");
  const [adding, setAdding] = useState(false);

  const boxes = useMemo(
    () => (process.flow ? linkableNodes(process.flow.document) : []),
    [process.flow],
  );

  async function add() {
    const text = line;
    if (parseSubtaskLines(text).length === 0 || adding) return;
    setAdding(true);
    setLine("");
    const added = await apply(addSubtasks({ taskId: task.id, text }), "detail.subtasks.addFailed");
    // A failed add gives the words back rather than swallowing them.
    if (!added) setLine(text);
    setAdding(false);
  }

  function shift(step: SubtaskRef, by: -1 | 1) {
    const ids = task.subtasks.map((s) => s.id);
    const from = ids.indexOf(step.id);
    const to = from + by;
    if (from === -1 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    void apply(reorderSubtasks({ taskId: task.id, orderedIds: ids }), "tasks.order.saveFailed");
  }

  return (
    <Block
      icon={ListChecks}
      title={t("process.steps.heading")}
      onComment={() => onComment(t("process.steps.heading"))}
    >
      {task.subtasks.length === 0 ? (
        <p className="mb-2 text-[13px] text-text-faint">{t("process.steps.empty")}</p>
      ) : (
        <ol className="space-y-2">
          {task.subtasks.map((step, index) => (
            <StepCard
              key={step.id}
              step={step}
              number={index + 1}
              count={task.subtasks.length}
              stage={stage}
              canEdit={canEdit}
              members={members}
              boxes={boxes}
              open={Boolean(step.flowNodeId) && step.flowNodeId === openNode}
              onOpen={() => onOpenNode(step.flowNodeId === openNode ? null : step.flowNodeId)}
              register={registerStep}
              onShift={(by) => shift(step, by)}
              apply={apply}
              onComment={() =>
                onComment(t("process.steps.commentRef", { number: index + 1, title: step.title }))
              }
            />
          ))}
        </ol>
      )}

      {canEdit && (
        <div className="mt-2 flex items-center gap-1.5">
          <Input
            value={line}
            placeholder={t("process.steps.addPlaceholder")}
            aria-label={t("process.steps.add")}
            onChange={(event) => setLine(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void add();
            }}
            className="h-8 flex-1"
          />
          <Button
            variant="secondary"
            size="md"
            disabled={!line.trim()}
            loading={adding}
            onClick={() => void add()}
          >
            <Plus className="h-3.5 w-3.5" />
            {t("common.add")}
          </Button>
        </div>
      )}
      <p className="mt-2 text-2xs text-text-faint">{t("process.steps.note")}</p>
    </Block>
  );
}

function StepCard({
  step,
  number,
  count,
  stage,
  canEdit,
  members,
  boxes,
  open,
  onOpen,
  register,
  onShift,
  apply,
  onComment,
}: {
  step: SubtaskRef;
  number: number;
  count: number;
  stage: ProcessStage;
  canEdit: boolean;
  members: MemberSummary[];
  boxes: { id: string; label: string }[];
  /** Opened from the flow above: drawn as the step you are looking at. */
  open: boolean;
  onOpen: () => void;
  register: (stepId: string, element: HTMLElement | null) => void;
  onShift: (by: -1 | 1) => void;
  apply: Apply;
  onComment: () => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(step.title);

  function commit() {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== step.title) {
      void apply(renameSubtask({ id: step.id, title: next }), "detail.saveFailed");
    } else {
      setDraft(step.title);
    }
  }

  const box = boxes.find((b) => b.id === step.flowNodeId) ?? null;
  const actorLabel = step.actor ? t(`process.actor.${step.actor}`) : null;

  return (
    <li
      ref={(element) => register(step.id, element)}
      className={cn(
        "rounded-lg border px-3 py-2.5 transition-colors",
        open ? "border-accent bg-accent-dim/40" : "border-line",
      )}
    >
      <div className="flex items-start gap-2">
        <Tooltip content={box ? t("process.steps.showInFlow") : t("process.steps.noBox")}>
          <button
            type="button"
            onClick={onOpen}
            disabled={!box}
            aria-pressed={open}
            aria-label={t("process.steps.stepNumber", { number })}
            className={cn(
              "mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-2xs font-semibold tabular-nums transition-colors",
              open
                ? "border-accent bg-accent-solid text-white"
                : "border-line-strong text-text-secondary enabled:hover:border-accent enabled:hover:text-accent-bright",
            )}
          >
            {number}
          </button>
        </Tooltip>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            {editing ? (
              <Input
                autoFocus
                value={draft}
                aria-label={t("detail.subtasks.rename", { title: step.title })}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
                className="h-6 min-w-40 flex-1 text-[13px]"
              />
            ) : canEdit ? (
              <button
                type="button"
                onClick={() => {
                  setDraft(step.title);
                  setEditing(true);
                }}
                className="min-w-0 rounded text-left text-[13px] font-medium leading-5 text-text hover:bg-hover"
              >
                {step.title}
              </button>
            ) : (
              <span className="min-w-0 text-[13px] font-medium leading-5 text-text">{step.title}</span>
            )}

            {/* Who performs the step. A chip that is also its own picker. */}
            {canEdit ? (
              <Menu>
                <MenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("process.steps.actorFor", { title: step.title })}
                    className={cn(
                      "rounded-full border px-1.5 text-2xs leading-[18px] transition-colors hover:border-accent hover:text-accent-bright",
                      actorLabel
                        ? "border-line-strong text-text-secondary"
                        : "border-dashed border-line-strong text-text-faint",
                    )}
                  >
                    {actorLabel ?? t("process.steps.actorUnset")}
                  </button>
                </MenuTrigger>
                <MenuContent align="start">
                  <MenuLabel>{t("process.steps.actor")}</MenuLabel>
                  <MenuRadioGroup
                    value={step.actor ?? NO_ACTOR}
                    onValueChange={(value) =>
                      void apply(
                        updateStep({ id: step.id, actor: value === NO_ACTOR ? null : (value as StepActor) }),
                        "detail.saveFailed",
                      )
                    }
                  >
                    {STEP_ACTORS.map((actor) => (
                      <MenuRadioItem key={actor} value={actor}>
                        {t(`process.actor.${actor}`)}
                      </MenuRadioItem>
                    ))}
                    <MenuRadioItem value={NO_ACTOR}>{t("process.steps.actorNone")}</MenuRadioItem>
                  </MenuRadioGroup>
                </MenuContent>
              </Menu>
            ) : (
              actorLabel && (
                <span className="rounded-full border border-line-strong px-1.5 text-2xs leading-[18px] text-text-secondary">
                  {actorLabel}
                </span>
              )
            )}
          </div>

          {/* Who checks it, in the team — the step's own assignee. */}
          <p className="mt-0.5 flex items-center gap-1 text-2xs text-text-faint">
            {step.assignee ? (
              <>
                <Avatar member={step.assignee} size="xs" />
                {t("process.steps.checkedBy", { name: step.assignee.name })}
              </>
            ) : (
              t("process.steps.checkedByNobody")
            )}
          </p>
        </div>

        <div className="flex shrink-0 items-center">
          <Tooltip content={t("process.commentOnStep")}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("process.commentOnStep")}
              onClick={onComment}
            >
              <MessageSquare className="h-3 w-3" />
            </Button>
          </Tooltip>

          {canEdit && (
            <Menu>
              <MenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("process.steps.actionsFor", { title: step.title })}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </Button>
              </MenuTrigger>
              <MenuContent align="end" className="w-56">
                <MenuLabel>{t("process.steps.box")}</MenuLabel>
                {boxes.length === 0 ? (
                  <p className="px-2 pb-1.5 text-2xs text-text-faint">{t("process.steps.boxNoFlow")}</p>
                ) : (
                  <MenuRadioGroup
                    value={step.flowNodeId ?? NO_BOX}
                    onValueChange={(value) =>
                      void apply(
                        updateStep({ id: step.id, flowNodeId: value === NO_BOX ? null : value }),
                        "detail.saveFailed",
                      )
                    }
                  >
                    {boxes.map((b) => (
                      <MenuRadioItem key={b.id} value={b.id}>
                        <span className="truncate">{b.label || b.id}</span>
                      </MenuRadioItem>
                    ))}
                    <MenuRadioItem value={NO_BOX}>{t("process.steps.boxNone")}</MenuRadioItem>
                  </MenuRadioGroup>
                )}

                <MenuSeparator />
                <MenuLabel>{t("process.steps.checker")}</MenuLabel>
                <MenuRadioGroup
                  value={step.assignee?.id ?? UNASSIGNED}
                  onValueChange={(value) =>
                    void apply(
                      assignSubtask({ id: step.id, memberId: value === UNASSIGNED ? null : value }),
                      "detail.saveFailed",
                    )
                  }
                >
                  {members.map((member) => (
                    <MenuRadioItem key={member.id} value={member.id}>
                      <Avatar member={member} size="xs" />
                      {member.name}
                    </MenuRadioItem>
                  ))}
                  <MenuRadioItem value={UNASSIGNED}>
                    <UserPlus className="h-3.5 w-3.5 text-text-faint" />
                    {t("common.unassigned")}
                  </MenuRadioItem>
                </MenuRadioGroup>

                <MenuSeparator />
                <MenuItem disabled={number === 1} onSelect={() => onShift(-1)}>
                  <ArrowUp className="h-3.5 w-3.5" />
                  {t("process.steps.moveUp")}
                </MenuItem>
                <MenuItem disabled={number === count} onSelect={() => onShift(1)}>
                  <ArrowDown className="h-3.5 w-3.5" />
                  {t("process.steps.moveDown")}
                </MenuItem>
                <MenuItem
                  destructive
                  onSelect={() => void apply(deleteSubtask(step.id), "detail.saveFailed")}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("process.steps.delete")}
                </MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      <StepScreenshots
        step={step}
        number={number}
        canEdit={canEdit}
        // Before the build a screenshot is a drawing of the screen to come;
        // once building has started it is, by default, the screen itself.
        defaultKind={stage === "DRAFT" || stage === "FLOW_REVIEW" ? "MOCK" : "REAL"}
        apply={apply}
      />
    </li>
  );
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

/** How each move reads on its button, and how loud the button is. */
const ACTION_BUTTON: Record<
  ProcessAction,
  { label: TranslationKey; variant: "primary" | "secondary" | "ghost" }
> = {
  REQUEST_FLOW: { label: "process.action.REQUEST_FLOW", variant: "primary" },
  APPROVE_FLOW: { label: "process.action.APPROVE_FLOW", variant: "primary" },
  REQUEST_PM: { label: "process.action.REQUEST_PM", variant: "primary" },
  APPROVE_PM: { label: "process.action.APPROVE_PM", variant: "primary" },
  CHANGES_PM: { label: "process.action.CHANGES_PM", variant: "secondary" },
  REQUEST_CEO: { label: "process.action.REQUEST_CEO", variant: "primary" },
  APPROVE_CEO: { label: "process.action.APPROVE_CEO", variant: "primary" },
  CHANGES_CEO: { label: "process.action.CHANGES_CEO", variant: "secondary" },
  REOPEN: { label: "process.action.REOPEN", variant: "ghost" },
};

function ReviewBlock({
  task,
  process,
  stage,
  role,
  apply,
  onComment,
}: {
  task: TaskView;
  process: ProcessView;
  stage: ProcessStage;
  role: ProcessRole;
  apply: Apply;
  onComment: (about: string) => void;
}) {
  const { t } = useI18n();
  const [running, setRunning] = useState<ProcessAction | null>(null);
  /** The send-back whose reason is being written. */
  const [explaining, setExplaining] = useState<ProcessAction | null>(null);
  const [reason, setReason] = useState("");

  const actions = availableActions(stage, role, { pmApproved: process.pmApproval !== null });
  // With the shortcut back to the CEO on offer, it is the obvious next move
  // and the longer way round becomes the alternative.
  const shortcut = actions.includes("REQUEST_CEO");

  const gaps = flowReviewGaps({
    goal: process.goal,
    hasFlow: (process.flow?.document.nodes.length ?? 0) > 0,
    stepCount: task.subtasks.length,
  });
  const withoutReal = stepsWithoutRealScreenshot(task.subtasks).length;

  /** Why a move cannot be made yet, for the one person who could make it. */
  function blockedBy(action: ProcessAction): string | null {
    if (action === "REQUEST_FLOW" && gaps.length > 0) {
      return t("process.review.needs", {
        list: gaps.map((gap) => t(`process.review.gap.${gap}`)).join(", "),
      });
    }
    if (
      (action === "REQUEST_FLOW" || action === "REQUEST_PM") &&
      !process.pmReviewer
    ) {
      return t("process.review.noPm");
    }
    if (action === "APPROVE_PM" || action === "REQUEST_CEO") {
      if (!process.ceo) return t("process.review.noCeo");
      if (task.subtasks.length === 0) return t("process.review.gap.steps");
      if (withoutReal > 0) return t("process.review.needsReal", { count: withoutReal });
    }
    return null;
  }

  async function run(action: ProcessAction, comment?: string) {
    setRunning(action);
    const done = await apply(
      runProcessAction({ taskId: task.id, action, comment: comment ?? null }),
      "process.review.failed",
    );
    setRunning(null);
    if (done) {
      setExplaining(null);
      setReason("");
      if (action === "APPROVE_CEO") toast.success(t("process.review.approvedToast"));
    }
  }

  const author = task.owner ?? task.creator;
  const waiting: Record<ProcessStage, string> = {
    DRAFT: t("process.review.waiting.DRAFT"),
    FLOW_REVIEW: process.pmReviewer
      ? t("process.review.waiting.FLOW_REVIEW", { name: process.pmReviewer.name })
      : t("process.review.noPm"),
    BUILDING: author
      ? t("process.review.waiting.BUILDING", { name: author.name })
      : t("process.review.waiting.BUILDING.nobody"),
    PM_REVIEW: process.pmReviewer
      ? t("process.review.waiting.PM_REVIEW", { name: process.pmReviewer.name })
      : t("process.review.noPm"),
    CEO_REVIEW: process.ceo
      ? t("process.review.waiting.CEO_REVIEW", { name: process.ceo.name })
      : t("process.review.noCeo"),
    DONE: t("process.review.waiting.DONE"),
  };

  const stageIndex = PROCESS_STAGES.indexOf(stage);

  // On a narrow screen the row holds three stages of six. It is scrolled so
  // the one the task is in sits in the middle — by setting the row's own
  // offset, because `scrollIntoView` would also drag the whole task down to
  // this block the moment it opened.
  const stagesRow = useRef<HTMLOListElement>(null);
  const currentStage = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const row = stagesRow.current;
    const chip = currentStage.current;
    if (!row || !chip) return;
    row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, [stage]);

  return (
    <Block icon={ShieldCheck} title={t("process.review")} onComment={() => onComment(t("process.review"))}>
      {/* Where it stands, along the whole line it travels. */}
      <ol
        ref={stagesRow}
        // One row that scrolls, rather than one that wraps: wrapped, the
        // line between two stages ends up dangling at the start of a row.
        className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        aria-label={t("process.review.stages")}
      >
        {PROCESS_STAGES.map((s, index) => {
          const past = index < stageIndex || stage === "DONE";
          const current = index === stageIndex && stage !== "DONE";
          return (
            <li
              key={s}
              ref={index === stageIndex ? currentStage : undefined}
              className="flex shrink-0 items-center gap-1"
            >
              {index > 0 && <span aria-hidden className="h-px w-3 bg-line-strong" />}
              <span
                aria-current={current ? "step" : undefined}
                className={cn(
                  "flex items-center gap-1 rounded-full border px-2 py-px text-2xs font-medium leading-5",
                  current && "border-accent bg-accent-dim text-accent-bright",
                  past && "border-transparent bg-success-dim text-success",
                  !current && !past && "border-line text-text-faint",
                )}
              >
                {past && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                {t(`process.stage.${s}`)}
              </span>
            </li>
          );
        })}
      </ol>

      {/* The three gates: who opened each, and when. */}
      <ul className="mt-3 space-y-1.5">
        <GateRow
          label={t("process.review.gate.flow")}
          approval={process.flowApproval}
          pending={stage === "FLOW_REVIEW"}
          holder={process.pmReviewer}
        />
        <GateRow
          label={t("process.review.gate.pm")}
          approval={process.pmApproval}
          pending={stage === "PM_REVIEW"}
          holder={process.pmReviewer}
        />
        <GateRow
          label={t("process.review.gate.ceo")}
          approval={process.ceoApproval}
          pending={stage === "CEO_REVIEW"}
          holder={process.ceo}
        />
      </ul>

      {/* What a build still lacks before the CEO can be shown it. */}
      {(stage === "BUILDING" || stage === "PM_REVIEW") && withoutReal > 0 && (
        <p className="mt-2.5 rounded-md bg-warning-dim px-2.5 py-1.5 text-2xs leading-4 text-warning">
          {t("process.review.needsReal", { count: withoutReal })}
        </p>
      )}

      <div className="mt-3 border-t border-line pt-3">
        {actions.length === 0 ? (
          <p className="text-xs text-text-muted">{waiting[stage]}</p>
        ) : explaining ? (
          <div className="space-y-2">
            <Textarea
              autoFocus
              rows={3}
              value={reason}
              maxLength={4000}
              aria-label={t("process.review.reason")}
              placeholder={t(
                actionNeedsComment(explaining)
                  ? "process.review.reasonRequired"
                  : "process.review.reasonOptional",
              )}
              onChange={(event) => setReason(event.target.value)}
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setExplaining(null);
                  setReason("");
                }}
              >
                {t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={actionNeedsComment(explaining) && !reason.trim()}
                loading={running === explaining}
                onClick={() => void run(explaining, reason)}
              >
                {t(ACTION_BUTTON[explaining].label)}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {actions.map((action) => {
              const button = ACTION_BUTTON[action];
              const blocked = blockedBy(action);
              const variant =
                action === "REQUEST_PM" && shortcut ? ("secondary" as const) : button.variant;
              const control = (
                <Button
                  key={action}
                  variant={variant}
                  size="sm"
                  disabled={blocked !== null || (running !== null && running !== action)}
                  loading={running === action}
                  onClick={() =>
                    actionTakesComment(action) ? setExplaining(action) : void run(action)
                  }
                  className={cn(action === "REOPEN" && "ml-auto")}
                >
                  {t(button.label)}
                </Button>
              );
              return blocked ? (
                <Tooltip key={action} content={blocked}>
                  <span>{control}</span>
                </Tooltip>
              ) : (
                control
              );
            })}
          </div>
        )}

        {/* Said out loud, not only in a tooltip: it is the thing to do next. */}
        {!explaining &&
          actions
            .map((action) => blockedBy(action))
            .filter((text, index, all): text is string => Boolean(text) && all.indexOf(text) === index)
            .map((text) => (
              <p key={text} className="mt-2 text-2xs leading-4 text-warning">
                {text}
              </p>
            ))}
      </div>

      {process.knowledgeDocId && (
        <Link
          href={`/knowledge/${process.knowledgeDocId}`}
          className="mt-3 flex items-center gap-1.5 text-2xs text-accent-bright hover:underline"
        >
          <BookOpen className="h-3 w-3" />
          {t(stage === "DONE" ? "process.review.page" : "process.review.pageOutdated")}
        </Link>
      )}
    </Block>
  );
}

function GateRow({
  label,
  approval,
  pending,
  holder,
}: {
  label: string;
  approval: ProcessApproval | null;
  /** The task is standing at this gate now. */
  pending: boolean;
  holder: MemberSummary | null;
}) {
  const { t, f } = useI18n();
  const { now } = useTasks();

  return (
    <li className="flex items-start gap-2 text-xs leading-5">
      <Dot
        tone={approval ? "tone-success" : pending ? "tone-warning" : "tone-neutral"}
        className="mt-[7px] h-2 w-2"
      />
      <span className="min-w-0 flex-1">
        <span className={cn("font-medium", approval ? "text-text" : "text-text-secondary")}>{label}</span>
        <span className="text-text-muted">
          {" · "}
          {approval
            ? t("process.review.by", {
                name: approval.by?.name ?? t("process.review.someone"),
                when: f.dateTime(approval.at, now),
              })
            : pending
              ? holder
                ? t("process.review.waitingFor", { name: holder.name })
                : t("process.review.nobodySet")
              : t("process.review.notYet")}
        </span>
      </span>
    </li>
  );
}

/**
 * Shown on a task that has a goal or a flow but sits in an ordinary section.
 *
 * Everything a process needs is on the task; what is missing is the section's
 * switch, which lives in a settings dialog two menus away. This happens for
 * real — an assistant drafts the process and files it under a section it just
 * made — and without this the task simply looks as if nothing was written. So
 * the task says what is going on and offers the switch where the person is
 * already looking.
 */
export function DormantProcessNotice({ section }: { section: SpaceSummary }) {
  const t = useT();
  const [working, setWorking] = useState(false);

  async function switchOn() {
    setWorking(true);
    // The action refreshes the page, which hands the task back as a process.
    const result = await updateSpace({ id: section.id, isProcess: true });
    setWorking(false);
    if (result.ok) {
      toast.success(t("process.dormant.done", { section: section.name }), {
        description: t("process.dormant.doneHint"),
      });
    } else {
      toast.error(t("process.dormant.failed"), { description: result.error });
    }
  }

  return (
    <div className="mx-4 mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line-accent bg-accent-dim/40 px-3.5 py-3">
      <Workflow className="h-4 w-4 shrink-0 text-accent-bright" />
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-[13px] font-medium text-text">
          {t("process.dormant.title", { section: section.name })}
        </p>
        <p className="mt-0.5 text-2xs leading-4 text-text-muted">{t("process.dormant.body")}</p>
      </div>
      <Button variant="primary" size="sm" loading={working} onClick={() => void switchOn()}>
        {t("process.dormant.action")}
      </Button>
    </div>
  );
}

/** The stage a process is in, as the pill in the task's header. */
export function ProcessStagePill({ task }: { task: TaskView }) {
  const t = useT();
  const stage = stageOf(task.status) ?? "DRAFT";
  const tone: Record<ProcessStage, string> = {
    DRAFT: "tone-neutral",
    FLOW_REVIEW: "tone-info",
    BUILDING: "tone-accent",
    PM_REVIEW: "tone-warning",
    CEO_REVIEW: "tone-warning",
    DONE: "tone-success",
  };
  return (
    <Badge tone={tone[stage]} variant="outline" className="rounded-full px-2.5">
      {t(`process.stage.${stage}`)}
    </Badge>
  );
}
