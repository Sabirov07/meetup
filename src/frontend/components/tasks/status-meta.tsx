"use client";

import { createContext, useCallback, useContext, useMemo } from "react";
import { statusMeta } from "@/shared/domain/labels";
import { PROCESS_STATUS_ORDER, isProcessStatus, stageOf } from "@/shared/domain/process";
import { findStatus, isBuiltinStatus, toneClass } from "@/shared/domain/statuses";
import type { TaskStatus, TaskStatusDef, TaskView } from "@/shared/domain/types";
import type { Translate } from "@/shared/i18n";
import { useT } from "@/frontend/i18n";
import { useTasks } from "./task-store";

export type StatusPresentation = {
  key: TaskStatus;
  /** The full name, e.g. "In progress" or a custom "In review". */
  label: string;
  /** The compact name used in the row, e.g. "Active". Custom ones use the label. */
  short: string;
  /** A `.tone-*` class name. */
  tone: string;
  builtin: boolean;
};

/**
 * How one status is shown: a built-in is translated from its key unless the
 * team renamed it, a custom one carries its own name and colour on its
 * definition.
 */
export function presentStatus(
  def: TaskStatusDef,
  t: Translate,
  /** Read as a stage of a process: there, the last one is "Done". */
  asProcess = false,
): StatusPresentation {
  const stage = stageOf(def.key);
  if (stage && (asProcess || isProcessStatus(def.key))) {
    // A stage is named by the app unless the team renamed its row, exactly
    // like a built-in. For the shared COMPLETED row the stage name wins only
    // while it still carries its default.
    const label = def.label || t(`process.stage.${stage}`);
    return {
      key: def.key,
      label,
      short: label,
      tone: toneClass(def.tone || "success"),
      builtin: true,
    };
  }
  if (isBuiltinStatus(def.key)) {
    return {
      key: def.key,
      label: def.label || t(`status.${def.key}.label`),
      short: def.label || t(`status.${def.key}.short`),
      tone: toneClass(def.tone || statusMeta[def.key].tone.replace("tone-", "")),
      builtin: true,
    };
  }
  return {
    key: def.key,
    label: def.label || def.key,
    short: def.label || def.key,
    tone: toneClass(def.tone),
    builtin: false,
  };
}

type StatusLookup = {
  statuses: TaskStatusDef[];
  /** One status, with a readable stand-in for a key that is no longer listed. */
  meta: (status: TaskStatus) => StatusPresentation;
  /** Every status, presented, in workspace order. */
  all: StatusPresentation[];
};

/**
 * Which statuses a surface lists.
 *
 * A workspace has two flows: its own statuses, and the six stages a process
 * moves through. They share one table but never one board, so each page says
 * which it is showing:
 *
 *  - `process` — a process section: its six stages, in their fixed order.
 *  - `plain`   — an ordinary section: the workspace's own statuses.
 *  - `mixed`   — pages that cut across sections (everyone's tasks, mine): the
 *    workspace's statuses, plus any stage a task on the page is actually in,
 *    so a process is never dropped from a list for want of a group to sit in
 *    and a team with no processes never sees an empty "PM review" column.
 */
export type StatusScope = "process" | "plain" | "mixed";

const StatusScopeContext = createContext<StatusScope>("mixed");
export const StatusScopeProvider = StatusScopeContext.Provider;

export function useStatusScope(): StatusScope {
  return useContext(StatusScopeContext);
}

/** The statuses a scope lists, out of everything the workspace has. */
export function scopeStatuses(
  statuses: TaskStatusDef[],
  scope: StatusScope,
  tasks: readonly TaskView[],
): TaskStatusDef[] {
  if (scope === "process") return PROCESS_STATUS_ORDER.map((key) => findStatus(statuses, key));
  if (scope === "plain") return statuses.filter((s) => !isProcessStatus(s.key));
  const inUse = new Set(tasks.map((task) => task.status));
  return statuses.filter((s) => !isProcessStatus(s.key) || inUse.has(s.key));
}

/**
 * Presents a list handed in as a prop, for a dialog that sits outside the
 * store. `listed` narrows what `all` and `statuses` offer; `meta` still
 * resolves any key the workspace has, so a task in a stage the page does not
 * list is still drawn with its real name.
 */
export function useStatusPresentation(
  statuses: TaskStatusDef[],
  listed: TaskStatusDef[] = statuses,
  asProcess = false,
): StatusLookup {
  const t = useT();
  const meta = useCallback(
    (status: TaskStatus) => presentStatus(findStatus(statuses, status), t),
    [statuses, t],
  );
  const all = useMemo(
    () => listed.map((s) => presentStatus(s, t, asProcess)),
    [listed, t, asProcess],
  );
  return { statuses: listed, meta, all };
}

/**
 * The statuses this page lists, from the task store, so every surface on it
 * agrees on the order and the names without each one looking them up.
 */
export function useStatusMeta(): StatusLookup {
  const { statuses, tasks } = useTasks();
  const scope = useStatusScope();
  const listed = useMemo(() => scopeStatuses(statuses, scope, tasks), [statuses, scope, tasks]);
  return useStatusPresentation(statuses, listed, scope === "process");
}
