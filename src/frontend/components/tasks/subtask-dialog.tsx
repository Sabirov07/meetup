"use client";

import { AlignLeft, Check, PenLine, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { describeSubtask } from "@/backend/actions/subtasks";
import { isEmptyDoc, toggleCheckboxLine } from "@/shared/doc/markdown";
import { SUBTASK_TITLE_MAX } from "@/shared/domain/subtasks";
import type { MemberSummary, SubtaskRef, TaskView } from "@/shared/domain/types";
import { useT, useTx } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
import { Avatar } from "@/frontend/components/ui/avatar";
import { Badge, Dot } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/frontend/components/ui/dialog";
import { Input } from "@/frontend/components/ui/field";
import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/frontend/components/ui/menu";
import { DocContent } from "@/frontend/components/doc/doc-content";
import { DocEditor } from "@/frontend/components/doc/doc-editor";
import { SaveBadge } from "@/frontend/components/doc/doc-meta";
import { useAutosavedDoc } from "@/frontend/components/doc/use-autosaved-doc";
import { useTasks } from "./task-store";

const UNASSIGNED = "__unassigned__";

/**
 * One subtask, opened from its row.
 *
 * A row has room for a name. What the step actually involves — the three
 * things to check, the screenshot of where to click — needs a page, and this is
 * it: the name, who has it, whether it is done, and a document underneath with
 * everything a task's own document can hold.
 *
 * It opens over the task rather than replacing it, the way the task opens over
 * its list: Escape or a click outside returns to the checklist it came from.
 * The document is saved as it is typed, and files dropped into it are kept on
 * the task the step belongs to.
 */
export function SubtaskDialog({
  task,
  subtask,
  members,
  onOpenChange,
  onToggle,
  onAssign,
  onRename,
}: {
  task: TaskView;
  /** The step on screen, or null when the window is closed. */
  subtask: (SubtaskRef & { done: boolean }) | null;
  members: MemberSummary[];
  onOpenChange: (open: boolean) => void;
  onToggle: (done: boolean) => void;
  onAssign: (memberId: string | null) => void;
  onRename: (title: string) => void;
}) {
  // The block menu inside the editor has first claim on Escape.
  const menuOpen = useRef(false);

  return (
    <Dialog open={subtask !== null} onOpenChange={onOpenChange}>
      {subtask && (
        <DialogContent
          showClose={false}
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            if (menuOpen.current) event.preventDefault();
          }}
          className="h-[min(84vh,44rem)] max-h-none max-w-[46rem] max-sm:h-[92dvh]"
        >
          <DialogTitle className="sr-only">{subtask.title}</DialogTitle>
          {/* Keyed by step, so another step opens with its own draft. */}
          <SubtaskBody
            key={subtask.id}
            task={task}
            subtask={subtask}
            members={members}
            onClose={() => onOpenChange(false)}
            onToggle={onToggle}
            onAssign={onAssign}
            onRename={onRename}
            onMenuOpenChange={(open) => {
              menuOpen.current = open;
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

function SubtaskBody({
  task,
  subtask,
  members,
  onClose,
  onToggle,
  onAssign,
  onRename,
  onMenuOpenChange,
}: {
  task: TaskView;
  subtask: SubtaskRef & { done: boolean };
  members: MemberSummary[];
  onClose: () => void;
  onToggle: (done: boolean) => void;
  onAssign: (memberId: string | null) => void;
  onRename: (title: string) => void;
  onMenuOpenChange: (open: boolean) => void;
}) {
  const { upsertTask } = useTasks();
  const t = useT();
  const tx = useTx();

  const [title, setTitle] = useState(subtask.title);
  const [editing, setEditing] = useState(false);

  const save = useCallback(
    async (next: string) => {
      const result = await describeSubtask({
        id: subtask.id,
        description: next.trim() ? next : null,
      });
      if (!result.ok) return result.error;
      upsertTask(result.data);
      return null;
    },
    [subtask.id, upsertTask],
  );

  const { draft, setDraft, replace, state, flush } = useAutosavedDoc({
    initial: subtask.description ?? "",
    save,
    errorTitle: "doc.saveFailed",
  });

  const empty = isEmptyDoc(draft);

  function commitTitle() {
    const next = title.trim();
    if (next && next !== subtask.title) onRename(next);
    else setTitle(subtask.title);
  }

  function finish() {
    setEditing(false);
    flush();
  }

  const toggleCheckbox = useCallback(
    (line: number) => {
      const next = toggleCheckboxLine(draft, line);
      if (next !== draft) replace(next);
    },
    [draft, replace],
  );

  return (
    <>
      <div className="flex shrink-0 items-start gap-2 border-b border-line px-4 py-3">
        <button
          onClick={() => onToggle(!subtask.done)}
          aria-label={t(subtask.done ? "detail.subtasks.markTodo" : "detail.subtasks.markDone", {
            title: subtask.title,
          })}
          aria-pressed={subtask.done}
          className={cn(
            "mt-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
            subtask.done
              ? "border-success bg-success text-canvas"
              : "border-line-strong text-transparent hover:border-accent hover:text-accent",
          )}
        >
          <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
        </button>

        <div className="min-w-0 flex-1">
          <Input
            value={title}
            maxLength={SUBTASK_TITLE_MAX}
            aria-label={t("detail.subtasks.rename", { title: subtask.title })}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            className={cn(
              "h-7 border-transparent bg-transparent px-1 text-sm font-semibold hover:border-line focus:border-line-strong",
              subtask.done && "text-text-muted line-through",
            )}
          />
          <p className="mt-0.5 truncate px-1 text-2xs text-text-faint">
            {t("detail.subtasks.partOf", { title: task.title })}
          </p>
        </div>

        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t("common.close")}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-2xs text-text-muted">{t("tasks.table.column.assignee")}</span>
          <Menu>
            <MenuTrigger asChild>
              <button
                aria-label={t("detail.subtasks.assign", { title: subtask.title })}
                className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-2 text-xs text-text transition-colors hover:bg-raised data-[state=open]:bg-raised"
              >
                <Avatar member={subtask.assignee} size="xs" />
                {subtask.assignee?.name ?? t("common.unassigned")}
              </button>
            </MenuTrigger>
            <MenuContent align="start">
              <MenuRadioGroup
                value={subtask.assignee?.id ?? UNASSIGNED}
                onValueChange={(value) => onAssign(value === UNASSIGNED ? null : value)}
              >
                {members.map((member) => (
                  <MenuRadioItem key={member.id} value={member.id}>
                    <Avatar member={member} size="xs" />
                    {member.name}
                  </MenuRadioItem>
                ))}
                <MenuRadioItem value={UNASSIGNED}>
                  <Avatar member={null} size="xs" />
                  {t("common.unassigned")}
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-2xs text-text-muted">{t("tasks.table.column.status")}</span>
          <button
            onClick={() => onToggle(!subtask.done)}
            aria-label={t("detail.subtasks.setStatus", { title: subtask.title })}
            className="flex h-7 items-center rounded-md px-0.5 transition-colors hover:bg-raised"
          >
            <Badge tone={subtask.done ? "tone-success" : "tone-neutral"}>
              <Dot tone={subtask.done ? "tone-success" : "tone-neutral"} />
              {t(subtask.done ? "detail.subtasks.status.done" : "detail.subtasks.status.open")}
            </Badge>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3.5">
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
          <p className="eyebrow flex items-center gap-1.5">
            <AlignLeft className="h-3 w-3" />
            {t("detail.subtasks.description")}
          </p>
          <SaveBadge state={state} />
        </div>

        {editing ? (
          <DocEditor
            value={draft}
            onChange={setDraft}
            attachTo={{ kind: "task", id: task.id }}
            autoFocus
            minHeight="min-h-[14rem]"
            onSaveRequest={finish}
            onExitRequest={finish}
            onMenuOpenChange={onMenuOpenChange}
            footer={
              <div className="flex items-center justify-between gap-2 pt-1.5">
                <p className="text-2xs text-text-faint">
                  {tx("doc.editorHint", {
                    slash: <kbd className="font-sans">/</kbd>,
                    save: <kbd className="font-sans">⌘↵</kbd>,
                  })}
                </p>
                <Button size="sm" variant="secondary" onClick={finish}>
                  {t("common.done")}
                </Button>
              </div>
            }
          />
        ) : empty ? (
          <button
            onClick={() => setEditing(true)}
            className="-mx-1 flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-hover"
          >
            <PenLine className="h-3.5 w-3.5 shrink-0 text-text-faint" />
            <span className="text-[13px] text-text-faint">
              {t("detail.subtasks.descriptionEmpty")}
            </span>
          </button>
        ) : (
          <div
            // Clicking the prose opens the editor, unless the click landed on
            // something that already does its own thing.
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("a,button,input,label")) return;
              setEditing(true);
            }}
            className="-mx-1 cursor-text rounded px-1 py-0.5"
          >
            <DocContent markdown={draft} onToggleCheckbox={toggleCheckbox} />
          </div>
        )}
      </div>
    </>
  );
}
