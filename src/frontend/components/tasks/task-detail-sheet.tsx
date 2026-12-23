"use client";

import {
  Check,
  ChevronRight,
  GitBranch,
  Link2,
  Pencil,
  Plus,
  Quote,
  Share2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { addDependency, removeDependency, updateTask } from "@/backend/actions/tasks";
import { setProcessReviewers } from "@/backend/actions/workspace";
import {
  NO_SPACE,
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  type TaskView,
} from "@/shared/domain/types";
import { evidenceMeta, priorityMeta } from "@/shared/domain/labels";
import { processRole } from "@/shared/domain/process";
import {
  factorLabel,
  smartScore,
  suggestedPriority,
  unmetDependencies,
} from "@/shared/domain/priority";
import { useI18n, useT, useTx } from "@/frontend/i18n";
import { toDateInputValue } from "@/frontend/i18n/format";
import { cn } from "@/frontend/lib/utils";
import { Avatar, AvatarStack } from "@/frontend/components/ui/avatar";
import { Badge, Dot } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/frontend/components/ui/dialog";
import { Separator, Switch, Tooltip } from "@/frontend/components/ui/feedback";
import { RelativeTime } from "@/frontend/components/ui/relative-time";
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/frontend/components/ui/field";
import { spaceDot } from "@/frontend/components/spaces/space-color";
import { Discussion } from "./discussion";
import { TaskDoc } from "./task-doc";
import { TaskFormDialog } from "./task-form-dialog";
import { TaskHistory } from "./task-history";
import { TaskSubtasks } from "./task-subtasks";
import { ProcessBlocks } from "./process-blocks";
import { taskLink, useTasks } from "./task-store";
import { useStatusMeta } from "./status-meta";
import { Menu, MenuContent, MenuTrigger } from "@/frontend/components/ui/menu";
import { PeopleMenuItems } from "./task-people";

/**
 * One task, opened over whichever list it was clicked in.
 *
 * A centred modal: the task takes the middle of the screen and the width a
 * document, a flow and a strip of screenshots need, with its properties in a
 * column beside the work rather than above it. It is still not a page — the
 * list stays behind it, Escape or a click outside returns to it, and the
 * address bar names the open task so it can be linked.
 *
 * The name is from when this was a drawer on the right-hand edge. That shape
 * suited a task that was a title and six fields; it left a process's flow a
 * few hundred pixels to be read in.
 */
export function TaskDetailSheet() {
  const { tasks, openTaskId, setOpenTaskId } = useTasks();
  const t = useT();
  const task = openTaskId ? (tasks.find((t) => t.id === openTaskId) ?? null) : null;

  /**
   * Who owns Escape right now.
   *
   * While the document editor or the subtask composer is open, Escape belongs
   * to it — closing the editor, finishing the run of steps — and the drawer
   * gets the next one. Radix dismisses from a capture-phase listener, so this
   * has to be decided here rather than by stopping the event further down.
   */
  const escapeOwners = useRef(new Set<string>());
  const claimEscape = useCallback((owner: string, claimed: boolean) => {
    if (claimed) escapeOwners.current.add(owner);
    else escapeOwners.current.delete(owner);
  }, []);

  /**
   * A link naming a task this workspace does not have.
   *
   * Usually a link from a workspace the reader is not in, or one sent after
   * the task was deleted. Either way the address bar is making a promise the
   * page cannot keep, so it is corrected and the reason said out loud — an
   * ordinary-looking list with no drawer would read as the link being ignored.
   *
   * Every surface holds the whole workspace list, so a miss here is genuinely
   * "not here" rather than "not on this page".
   */
  const reportedMissing = useRef<string | null>(null);
  useEffect(() => {
    if (!openTaskId || task) return;
    if (reportedMissing.current === openTaskId) return;
    reportedMissing.current = openTaskId;
    toast.error(t("detail.link.notHere"), { description: t("detail.link.notHereWhy") });
    setOpenTaskId(null);
  }, [openTaskId, task, setOpenTaskId, t]);

  return (
    <Dialog open={Boolean(task)} onOpenChange={(open) => !open && setOpenTaskId(null)}>
      {task && (
        <DialogContent
          aria-describedby={undefined}
          // The header below has its own close button, beside the other
          // actions, so the dialog's corner one would be a second.
          showClose={false}
          className={cn(
            // A fixed, tall frame: the discussion loads after the task opens,
            // and a modal that grew with it would jump under the pointer.
            "h-[min(92vh,60rem)] max-h-none",
            // On a phone there is no margin worth keeping: a modal inset by
            // a thumb's width on every side is the same page with less room.
            "max-sm:h-dvh max-sm:max-h-none max-sm:rounded-none max-sm:border-0 max-sm:pt-safe",
            // A process carries a flow and strips of screenshots, so it gets
            // the room for four boxes side by side.
            task.process ? "max-w-[78rem]" : "max-w-[62rem]",
          )}
          onEscapeKeyDown={(event) => {
            if (escapeOwners.current.size > 0) event.preventDefault();
          }}
        >
          <DialogTitle className="sr-only">{task.title}</DialogTitle>
          {/* Keyed by task id so opening a different task remounts with
              fresh drafts, instead of resetting them from an effect. */}
          <TaskDetail key={task.id} task={task} claimEscape={claimEscape} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function TaskDetail({
  task,
  claimEscape,
}: {
  task: TaskView;
  /** Tells the drawer that a control inside it has a claim on Escape. */
  claimEscape: (owner: string, claimed: boolean) => void;
}) {
  const {
    members,
    spaces,
    statuses,
    now,
    move,
    remove,
    upsertTask,
    setOpenTaskId,
    tasks,
    currentMemberId,
  } = useTasks();
  const process = task.process;
  const mayEditProcess = process
    ? processRole(
        {
          ownerId: task.owner?.id ?? null,
          creatorId: task.creator?.id ?? null,
          pmReviewerId: process.pmReviewer?.id ?? null,
          ceoId: process.ceo?.id ?? null,
        },
        currentMemberId,
      ).canEdit
    : false;
  /** Whether the properties are unfolded, where the layout folds them. */
  const [detailsOpen, setDetailsOpen] = useState(false);
  /** The block someone asked to comment on, handed to the discussion below. */
  const [commentAbout, setCommentAbout] = useState<{ text: string; nonce: number } | null>(null);
  const { meta: statusOf, all: allStatuses } = useStatusMeta();
  const { t, f } = useI18n();
  const tx = useTx();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(task.title);
  const [editOpen, setEditOpen] = useState(false);

  const [addingDependency, setAddingDependency] = useState(false);

  // Stable per owner, so the effects downstream that watch these do not
  // re-run on every render of the drawer.
  const docClaimsEscape = useCallback(
    (claims: boolean) => claimEscape("doc", claims),
    [claimEscape],
  );
  const subtasksClaimEscape = useCallback(
    (claims: boolean) => claimEscape("subtasks", claims),
    [claimEscape],
  );
  const processClaimsEscape = useCallback(
    (claims: boolean) => claimEscape("process", claims),
    [claimEscape],
  );

  const isAdministrator =
    members.find((member) => member.id === currentMemberId)?.role === "ADMINISTRATOR";

  /** The CEO is the workspace's, so this changes it for every process in it. */
  async function setWorkspaceCeo(ceoMemberId: string | null) {
    // The action refreshes the page, which hands every process back with its
    // new approver.
    const result = await setProcessReviewers({ ceoMemberId });
    if (!result.ok) toast.error(t("detail.saveFailed"), { description: result.error });
  }

  async function save(change: Parameters<typeof updateTask>[0]) {
    const result = await updateTask(change);
    if (result.ok) upsertTask(result.data);
    else toast.error(t("detail.saveFailed"), { description: result.error });
  }

  const due = f.dueDate(task.dueDate, now);
  const unmet = unmetDependencies(task);
  const activeDependents = task.dependents.filter((d) => d.status !== "COMPLETED");
  const liveSuggestion = suggestedPriority(task, now);
  const factors = smartScore(task, now).factors;

  return (
    <>
      {/* Header. On a phone the actions take a row of their own above the
          title: beside it they left a long title four words a line. */}
      <div className="flex shrink-0 flex-wrap items-start gap-x-2 gap-y-1.5 border-b border-line px-4 py-3">
        <div className="order-2 flex min-w-0 basis-full items-start gap-2 sm:order-none sm:flex-1 sm:basis-0">
        <button
          onClick={() =>
            move(task.id, { status: task.status === "COMPLETED" ? "TODO" : "COMPLETED" })
          }
          aria-label={
            task.status === "COMPLETED" ? t("tasks.row.markTodo") : t("tasks.row.markComplete")
          }
          className={cn(
            "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
            task.status === "COMPLETED"
              ? "border-success bg-success text-canvas"
              : "border-line-strong text-transparent hover:border-accent hover:text-accent",
          )}
        >
          <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
        </button>

        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <Input
              value={titleDraft}
              autoFocus
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={() => {
                setEditingTitle(false);
                if (titleDraft.trim() !== task.title && titleDraft.trim().length >= 3) {
                  void save({ id: task.id, title: titleDraft.trim() });
                } else {
                  setTitleDraft(task.title);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") {
                  setTitleDraft(task.title);
                  setEditingTitle(false);
                }
              }}
              className="h-7 text-sm font-semibold"
            />
          ) : (
            <button
              onClick={() => setEditingTitle(true)}
              className="group/title -mx-1 flex w-full items-start gap-1.5 rounded px-1 text-left hover:bg-hover"
            >
              <h2
                className={cn(
                  "text-sm font-semibold leading-5 tracking-[-0.01em]",
                  task.status === "COMPLETED" ? "text-text-muted line-through" : "text-text",
                )}
              >
                {task.title}
              </h2>
              <Pencil className="mt-0.5 h-3 w-3 shrink-0 text-text-faint opacity-0 transition-opacity group-hover/title:opacity-100" />
            </button>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-2xs text-text-faint">
            <span>
              {tx("detail.createdAgo", { when: <RelativeTime value={task.createdAt} /> })}
            </span>
            {task.creator && (
              <>
                <span aria-hidden>·</span>
                <span>{t("detail.byPerson", { name: task.creator.name })}</span>
              </>
            )}
            {task.completedAt && (
              <>
                <span aria-hidden>·</span>
                <span className="text-success">
                  {tx("detail.completedAgo", {
                    when: <RelativeTime value={task.completedAt} />,
                  })}
                </span>
              </>
            )}
          </div>
        </div>
        </div>

        <div className="order-1 flex w-full shrink-0 items-center gap-1 sm:order-none sm:w-auto">
          {/* Pushes the buttons to the far edge when they have the row. */}
          <span aria-hidden className="flex-1 sm:hidden" />
          <CopyLinkButton task={task} />
          <Tooltip content={t("detail.editAllFields")}>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setEditOpen(true)}
              aria-label={t("detail.editTask")}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
          <Tooltip content={t("detail.deleteTask")}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("detail.deleteTask")}
              onClick={() => remove(task.id)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setOpenTaskId(null)}
            aria-label={t("common.close")}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Body. Two columns on a wide screen — the work on the left, the facts
          about it on the right — the way a task opens in Jira, ClickUp or
          Trello: what you came to read gets the width, and the properties
          stay in view beside it instead of pushing it down the page.

          Three pieces rather than two, so that a narrow screen can stack
          them in the order they are wanted there: the properties, then the
          work, then the reference sections. On a wide one the first and the
          last share the right-hand column. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_19rem] lg:grid-rows-[auto_minmax(0,1fr)] lg:overflow-hidden">
        <div className="order-2 min-w-0 shrink-0 lg:order-none lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:min-h-0 lg:overflow-y-auto">
          {process ? (
            <>
              {/* A process leads with what is reviewed — goal, flow, steps with
                  their screenshots, and the review itself. Its steps are the
                  task's own checklist, drawn as steps of a flow rather than as
                  things to tick. The free-form document follows, for whatever
                  does not fit a block. */}
              <ProcessBlocks
                task={task}
                process={process}
                onCapturesEscapeChange={processClaimsEscape}
                onComment={(text) => setCommentAbout({ text, nonce: Date.now() })}
              />
              <Separator />
              <TaskDoc task={task} onCapturesEscapeChange={docClaimsEscape} />
            </>
          ) : (
            <>
              {/* The task's document: rich text, checklists and screenshots. */}
              <TaskDoc task={task} onCapturesEscapeChange={docClaimsEscape} />

              {/* The steps inside it. Under the brief, because that is the order the
                  work is read in: what this is, then what it breaks down into. */}
              <Separator />
              <TaskSubtasks task={task} onCapturesEscapeChange={subtasksClaimEscape} />
            </>
          )}

          {/* The conversation on this task */}
          <Separator />
          <Discussion task={task} about={commentAbout} />
        </div>

        <div className="order-1 shrink-0 border-b border-line lg:order-none lg:col-start-2 lg:row-start-1 lg:border-b-0 lg:border-l">
          {/* Properties. Stacked above the work, nine rows of them are a
              screenful to scroll past before the task says anything — so in
              the one-column layout they fold behind a line that names the
              three most asked-about. Beside the work, they are always open. */}
          <button
            type="button"
            onClick={() => setDetailsOpen((value) => !value)}
            aria-expanded={detailsOpen}
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-hover lg:hidden"
          >
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 shrink-0 text-text-faint transition-transform",
                detailsOpen && "rotate-90",
              )}
            />
            <span className="shrink-0 text-xs font-medium text-text">{t("detail.details")}</span>
            <span className="min-w-0 flex-1 truncate text-right text-2xs text-text-faint">
              {[
                statusOf(task.status).label,
                task.owner?.name ?? t("common.unassigned"),
                t(`priority.${task.priority}.label`),
                task.dueDate ? due.text : null,
                task.space?.name ?? null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </button>
          <div className={cn("space-y-2.5 px-4 pb-3.5 lg:block lg:py-3.5", !detailsOpen && "hidden")}>
            <Property label={t("detail.property.status")}>
              <Select
                value={task.status}
                onValueChange={(value) => move(task.id, { status: value as TaskView["status"] })}
              >
                <SelectTrigger size="sm" className="w-full">
                  <span className="flex items-center gap-1.5">
                    <Dot tone={statusOf(task.status).tone} />
                    {statusOf(task.status).label}
                  </span>
                </SelectTrigger>
                <SelectContent>
                  {allStatuses.map((status) => (
                    <SelectItem key={status.key} value={status.key}>
                      {status.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Property>

            <Property label={t("detail.property.assignee")}>
              <Select
                value={task.owner?.id ?? "UNASSIGNED"}
                onValueChange={(value) =>
                  move(task.id, { ownerMemberId: value === "UNASSIGNED" ? null : value })
                }
              >
                <SelectTrigger size="sm" className="w-full">
                  <span className="flex items-center gap-1.5">
                    <Avatar member={task.owner} size="xs" />
                    {task.owner?.name ?? t("common.unassigned")}
                  </span>
                </SelectTrigger>
                <SelectContent>
                  {members.map((member) => (
                    <SelectItem key={member.id} value={member.id}>
                      {member.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="UNASSIGNED">{t("common.unassigned")}</SelectItem>
                </SelectContent>
              </Select>
            </Property>

            {members.length > 1 && (
              <Property label={t("detail.property.alsoOn")}>
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md border border-line bg-surface px-2 text-left text-xs text-text transition-colors hover:bg-raised data-[state=open]:bg-raised"
                    >
                      {task.assignees.length > 0 ? (
                        <>
                          <AvatarStack members={task.assignees} size="xs" max={3} />
                          <span className="min-w-0 truncate">
                            {task.assignees.map((m) => m.name).join(", ")}
                          </span>
                        </>
                      ) : (
                        <span className="text-text-faint">{t("tasks.people.nobodyElse")}</span>
                      )}
                    </button>
                  </MenuTrigger>
                  <MenuContent align="start">
                    <PeopleMenuItems
                      members={members}
                      ownerId={task.owner?.id ?? null}
                      assigneeIds={task.assignees.map((m) => m.id)}
                      onOwnerChange={(ownerMemberId) => move(task.id, { ownerMemberId })}
                      onAssigneesChange={(assigneeMemberIds) =>
                        move(task.id, { assigneeMemberIds })
                      }
                    />
                  </MenuContent>
                </Menu>
              </Property>
            )}

            <Property label={t("detail.property.priority")}>
              <div className="space-y-1.5">
                <Select
                  value={task.priority}
                  onValueChange={(value) => void save({ id: task.id, priority: value as TaskView["priority"] })}
                >
                  <SelectTrigger size="sm" className="w-full">
                    <span className="flex items-center gap-1.5">
                      <Dot tone={priorityMeta[task.priority].tone} />
                      {t(`priority.${task.priority}.label`)}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {TASK_PRIORITIES.map((priority) => (
                      <SelectItem key={priority} value={priority}>
                        {t(`priority.${priority}.label`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {/* An AI or engine suggestion is shown, never applied silently. */}
                {task.aiSuggestedPriority && task.aiSuggestedPriority !== task.priority && (
                  <Suggestion
                    text={t("detail.suggested", {
                      value: t(`priority.${task.aiSuggestedPriority}.label`),
                    })}
                    detail={task.aiPriorityRationale}
                    onApply={() => void save({ id: task.id, priority: task.aiSuggestedPriority! })}
                  />
                )}
                {!task.aiSuggestedPriority && liveSuggestion && liveSuggestion !== task.priority && (
                  <Suggestion
                    text={t("detail.consider", {
                      value: t(`priority.${liveSuggestion}.label`),
                    })}
                    detail={t("detail.considerWhy")}
                    onApply={() => void save({ id: task.id, priority: liveSuggestion })}
                  />
                )}
              </div>
            </Property>

            <Property label={t("detail.property.deadline")}>
              <div className="flex items-center gap-2">
                <Input
                  type="date"
                  value={toDateInputValue(task.dueDate)}
                  onChange={(event) => void save({ id: task.id, dueDate: event.target.value || null })}
                  className="h-7 text-xs"
                />
                {task.dueDate && (
                  <span
                    className={cn(
                      "shrink-0 text-2xs",
                      due.overdue ? "font-medium text-danger" : "text-text-faint",
                    )}
                  >
                    {due.text}
                  </span>
                )}
              </div>
            </Property>

            {spaces.length > 0 && (
              <Property label={t("spaces.field")}>
                <Select
                  value={task.space?.id ?? NO_SPACE}
                  onValueChange={(value) =>
                    void save({ id: task.id, spaceId: value === NO_SPACE ? null : value })
                  }
                >
                  <SelectTrigger size="sm" className="w-full">
                    <span className="flex min-w-0 items-center gap-1.5">
                      {task.space && (
                        <span
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            spaceDot(task.space.colorToken),
                          )}
                        />
                      )}
                      <span className="truncate">{task.space?.name ?? t("spaces.unfiled")}</span>
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SPACE}>{t("spaces.unfiled")}</SelectItem>
                    {spaces.map((space) => (
                      <SelectItem key={space.id} value={space.id}>
                        {space.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Property>
            )}

            <Property label={t("detail.property.category")}>
              <Select
                value={task.category}
                onValueChange={(value) => void save({ id: task.id, category: value as TaskView["category"] })}
              >
                <SelectTrigger size="sm" className="w-full">
                  {t(`category.${task.category}.label`)}
                </SelectTrigger>
                <SelectContent>
                  {TASK_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                      {t(`category.${category}.label`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Property>

            {task.labels.length > 0 && (
              <Property label={t("detail.property.labels")}>
                <div className="flex flex-wrap gap-1 py-1">
                  {task.labels.map((label) => (
                    <span
                      key={label}
                      className="rounded-[4px] bg-raised px-1.5 py-0.5 text-2xs text-text-muted"
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </Property>
            )}

            {/* What makes this task a process, and who signs it off. Last,
                under a rule: it is set once and then left alone, unlike the
                rows above it. */}
            <div className="space-y-2.5 border-t border-line pt-2.5">
              <Property label={t("process.switch")}>
                <Tooltip
                  content={
                    process?.bySection && task.space
                      ? t("process.switch.bySection", { section: task.space.name })
                      : process && !mayEditProcess
                        ? t("process.switch.locked")
                        : t("process.switch.hint")
                  }
                >
                  <span className="flex h-7 items-center">
                    <Switch
                      checked={process !== null}
                      disabled={process !== null && (process.bySection || !mayEditProcess)}
                      onCheckedChange={(isProcess) => void save({ id: task.id, isProcess })}
                      aria-label={t("process.switch")}
                    />
                  </span>
                </Tooltip>
              </Property>

              {process && (
                <>
                  <Property label={t("process.pmReviewer")}>
                    <Select
                      value={process.pmReviewerIsOwn ? (process.pmReviewer?.id ?? "DEFAULT") : "DEFAULT"}
                      disabled={!mayEditProcess}
                      onValueChange={(value) =>
                        void save({
                          id: task.id,
                          pmReviewerMemberId: value === "DEFAULT" ? null : value,
                        })
                      }
                    >
                      <SelectTrigger size="sm" className="w-full">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Avatar member={process.pmReviewer} size="xs" />
                          <span className="truncate">
                            {process.pmReviewer?.name ?? t("process.reviewer.unset")}
                          </span>
                        </span>
                      </SelectTrigger>
                      <SelectContent>
                        {members.map((member) => (
                          <SelectItem key={member.id} value={member.id}>
                            {member.name}
                          </SelectItem>
                        ))}
                        <SelectItem value="DEFAULT">{t("process.reviewer.workspaceDefault")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Property>
                  <Property label={t("process.ceo")}>
                    {isAdministrator ? (
                      // Whoever gives the final approval is set once, for the
                      // workspace — but an administrator looking at a task that
                      // says "not set" should be able to set it here, not be
                      // sent to the settings page.
                      <Tooltip content={t("process.ceo.workspaceWide")}>
                        <span className="block min-w-0">
                          <Select
                            value={process.ceo?.id ?? "UNASSIGNED"}
                            onValueChange={(value) =>
                              void setWorkspaceCeo(value === "UNASSIGNED" ? null : value)
                            }
                          >
                            <SelectTrigger size="sm" className="w-full">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <Avatar member={process.ceo} size="xs" />
                                <span className="truncate">
                                  {process.ceo?.name ?? t("process.reviewer.unset")}
                                </span>
                              </span>
                            </SelectTrigger>
                            <SelectContent>
                              {members.map((member) => (
                                <SelectItem key={member.id} value={member.id}>
                                  {member.name}
                                </SelectItem>
                              ))}
                              <SelectItem value="UNASSIGNED">{t("process.reviewer.unset")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </span>
                      </Tooltip>
                    ) : (
                      <Tooltip content={t("process.ceo.hint")}>
                        <span className="flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-dashed border-line px-2 text-xs text-text-secondary">
                          <Avatar member={process.ceo} size="xs" />
                          <span className="truncate">{process.ceo?.name ?? t("process.reviewer.unset")}</span>
                        </span>
                      </Tooltip>
                    )}
                  </Property>
                </>
              )}
            </div>
          </div>

        </div>

        <div className="order-3 shrink-0 lg:order-none lg:col-start-2 lg:row-start-2 lg:min-h-0 lg:overflow-y-auto lg:border-l">
          {/* Why it ranks where it does */}
          {task.status !== "COMPLETED" && factors.length > 0 && (
            <>
              <Separator />
              <section className="px-4 py-3.5">
                <p className="eyebrow mb-2">{t("detail.ranking.heading")}</p>
                <ul className="space-y-1">
                  {factors.map((factor) => (
                    <li key={factor.key} className="flex items-center gap-2 text-2xs">
                      <span
                        className={cn(
                          "w-9 shrink-0 text-right tabular-nums",
                          factor.weight < 0 ? "text-success" : "text-text-faint",
                        )}
                      >
                        {factor.weight < 0 ? "↑" : "↓"} {Math.abs(factor.weight)}
                      </span>
                      <span className="text-text-secondary">{factorLabel(factor, t)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-2xs leading-4 text-text-faint">
                  {t("detail.ranking.note")}
                </p>
              </section>
            </>
          )}

          {/* Dependencies */}
          <Separator />
          <section className="px-4 py-3.5">
            <div className="mb-2 flex items-center justify-between">
              <p className="eyebrow">{t("detail.dependencies")}</p>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setAddingDependency((value) => !value)}
              >
                <Plus className="h-3 w-3" />
                {t("common.add")}
              </Button>
            </div>

            {addingDependency && (
              <DependencyPicker
                task={task}
                candidates={tasks}
                onDone={() => setAddingDependency(false)}
              />
            )}

            {task.dependencies.length === 0 && activeDependents.length === 0 && !addingDependency && (
              <p className="text-2xs text-text-faint">{t("detail.dependencies.empty")}</p>
            )}

            {task.dependencies.length > 0 && (
              <div className="space-y-1">
                <p className="text-2xs text-text-muted">{t("detail.dependencies.waitingOn")}</p>
                {task.dependencies.map((dependency) => (
                  <div
                    key={dependency.id}
                    className="flex items-center gap-2 rounded-md bg-raised px-2 py-1.5"
                  >
                    <Dot tone={statusOf(dependency.status).tone} />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-2xs",
                        dependency.status === "COMPLETED"
                          ? "text-text-faint line-through"
                          : "text-text-secondary",
                      )}
                    >
                      {dependency.title}
                    </span>
                    <button
                      onClick={() =>
                        void removeDependency({
                          taskId: task.id,
                          dependsOnTaskId: dependency.id,
                        }).then((result) => {
                          if (result.ok) upsertTask(result.data);
                        })
                      }
                      aria-label={t("detail.dependencies.unlink", { title: dependency.title })}
                      className="shrink-0 rounded p-0.5 text-text-faint hover:text-danger"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {unmet.length > 0 && (
                  <p className="pt-0.5 text-2xs text-warning">
                    {t("detail.dependencies.unfinished", { count: unmet.length })}
                  </p>
                )}
              </div>
            )}

            {activeDependents.length > 0 && (
              <div className="mt-2.5 space-y-1">
                <p className="flex items-center gap-1 text-2xs text-text-muted">
                  <GitBranch className="h-3 w-3" />
                  {t("detail.dependencies.blocking")}
                </p>
                {activeDependents.map((dependent) => (
                  <div
                    key={dependent.id}
                    className="flex items-center gap-2 rounded-md bg-raised px-2 py-1.5"
                  >
                    <Dot tone={statusOf(dependent.status).tone} />
                    <span className="min-w-0 flex-1 truncate text-2xs text-text-secondary">
                      {dependent.title}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Where it came from */}
          {(task.sourceMeeting || task.sourceExcerpt) && (
            <>
              <Separator />
              <section className="px-4 py-3.5">
                <p className="eyebrow mb-2">{t("detail.source.heading")}</p>
                {task.sourceMeeting && (
                  <Link
                    href={`/meetings/${task.sourceMeeting.id}`}
                    className="flex items-center gap-1.5 text-2xs text-accent-bright hover:underline"
                  >
                    <Link2 className="h-3 w-3" />
                    {task.sourceMeeting.title}
                  </Link>
                )}
                {task.sourceExcerpt && (
                  <blockquote className="mt-2 border-l-2 border-line-accent pl-2.5">
                    <p className="flex gap-1.5 text-2xs italic leading-5 text-text-muted">
                      <Quote className="mt-0.5 h-3 w-3 shrink-0" />
                      {task.sourceExcerpt}
                    </p>
                  </blockquote>
                )}
                {task.isAiGenerated && (
                  <p className="mt-2 flex items-center gap-1.5 text-2xs text-text-faint">
                    <Sparkles className="h-3 w-3" />
                    {t(
                      task.confirmedByHuman
                        ? "detail.source.proposedConfirmed"
                        : "detail.source.proposed",
                    )}
                  </p>
                )}
              </section>
            </>
          )}

          {/* Who made it, who moved it, and when */}
          <Separator />
          <TaskHistory task={task} />

          <div className="px-4 pb-5 pt-1 text-2xs text-text-faint">
            {t("detail.lastUpdated", { when: f.dateTime(task.updatedAt, now) })}
          </div>
        </div>
      </div>

      <TaskFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        members={members}
        spaces={spaces}
        statuses={statuses}
        task={task}
        onSaved={upsertTask}
      />
    </>
  );
}

/**
 * Copies a link that opens this task for anyone in the workspace.
 *
 * The clipboard needs a secure context, which localhost and HTTPS both are —
 * but it can still be refused by permission policy, so a failure falls back to
 * showing the address rather than leaving the click with nothing to show for
 * it.
 */
function CopyLinkButton({ task }: { task: TaskView }) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(id);
  }, [copied]);

  async function copy() {
    const url = new URL(taskLink(task.id), window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      toast.message(t("detail.link.copyFailed"), { description: url });
    }
  }

  return (
    <Tooltip content={t(copied ? "detail.link.copied" : "detail.link.copy")}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("detail.link.copy")}
        onClick={() => void copy()}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-success" />
        ) : (
          <Share2 className="h-3.5 w-3.5" />
        )}
      </Button>
    </Tooltip>
  );
}

function Property({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-3">
      <span className="text-2xs text-text-muted">{label}</span>
      {children}
    </div>
  );
}

function Suggestion({
  text,
  detail,
  onApply,
}: {
  text: string;
  detail?: string | null;
  onApply: () => void;
}) {
  const t = useT();

  return (
    <div className="tone-accent rounded-md bg-[var(--tone-bg)] px-2 py-1.5">
      <div className="flex items-start gap-1.5">
        <Sparkles className="mt-px h-3 w-3 shrink-0 text-[var(--tone-fg)]" />
        <div className="min-w-0 flex-1">
          <p className="text-2xs font-medium text-[var(--tone-fg)]">{text}</p>
          {detail && <p className="mt-0.5 text-2xs leading-4 text-text-muted">{detail}</p>}
        </div>
        <button
          onClick={onApply}
          className="shrink-0 rounded-[4px] bg-accent-solid px-1.5 py-0.5 text-2xs font-medium text-white hover:bg-accent-solid-hover"
        >
          {t("detail.apply")}
        </button>
      </div>
    </div>
  );
}

function DependencyPicker({
  task,
  candidates,
  onDone,
}: {
  task: TaskView;
  candidates: TaskView[];
  onDone: () => void;
}) {
  const { upsertTask } = useTasks();
  const { meta: statusOf } = useStatusMeta();
  const t = useT();
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);

  const existing = new Set(task.dependencies.map((d) => d.id));
  const matches = candidates
    .filter(
      (candidate) =>
        candidate.id !== task.id &&
        !existing.has(candidate.id) &&
        candidate.title.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 6);

  return (
    <div className="mb-2 space-y-1.5 rounded-md border border-line-strong bg-canvas p-2">
      <Input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("detail.dependencies.find")}
        className="h-7 text-xs"
      />
      {matches.length === 0 ? (
        <p className="px-1 py-1 text-2xs text-text-faint">{t("detail.dependencies.noMatch")}</p>
      ) : (
        matches.map((candidate) => (
          <button
            key={candidate.id}
            disabled={pending}
            onClick={async () => {
              setPending(true);
              const result = await addDependency({
                taskId: task.id,
                dependsOnTaskId: candidate.id,
              });
              setPending(false);
              if (result.ok) {
                upsertTask(result.data);
                onDone();
              } else {
                toast.error(t("detail.dependencies.linkFailed"), { description: result.error });
              }
            }}
            className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-hover disabled:opacity-50"
          >
            <Dot tone={statusOf(candidate.status).tone} />
            <span className="min-w-0 flex-1 truncate text-2xs text-text-secondary">
              {candidate.title}
            </span>
          </button>
        ))
      )}
      <button onClick={onDone} className="px-1 text-2xs text-text-faint hover:text-text">
        {t("common.cancel")}
      </button>
    </div>
  );
}

/** Small helper used by the review page to show evidence level consistently. */
export function EvidenceBadge({ level }: { level: keyof typeof evidenceMeta }) {
  const t = useT();
  const meta = evidenceMeta[level];

  return (
    <Tooltip content={t(`evidence.${level}.description`)}>
      <span>
        <Badge tone={meta.tone} variant="outline">
          {t(`evidence.${level}.label`)}
        </Badge>
      </span>
    </Tooltip>
  );
}
