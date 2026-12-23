"use client";

import { History } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fetchTaskHistory } from "@/backend/actions/tasks";
import type { ActivityView, TaskPriority, TaskView } from "@/shared/domain/types";
import { TASK_PRIORITIES } from "@/shared/domain/types";
import type { TranslationKey } from "@/shared/i18n";
import { useI18n } from "@/frontend/i18n";
import { Avatar } from "@/frontend/components/ui/avatar";
import { RelativeTime } from "@/frontend/components/ui/relative-time";
import { useTasks } from "./task-store";
import { useStatusMeta } from "./status-meta";

/** How many entries are shown before the rest fold behind a button. */
const FOLDED = 6;

/** Events with a sentence of their own here; anything else reads as "updated". */
const LINES = new Set([
  "TASK_CREATED",
  "TASK_UPDATED",
  "TASK_STATUS_CHANGED",
  "TASK_OWNER_CHANGED",
  "TASK_PRIORITY_CHANGED",
  "TASK_DUE_DATE_CHANGED",
  "TASK_COMPLETED",
  "TASK_REOPENED",
  "PROPOSAL_APPROVED",
]);

/** A change to one of these fields is described by the field, not the event. */
const FIELD_LINES: Record<string, TranslationKey> = {
  assignees: "history.field.assignees",
  space: "history.field.space",
  subtasks: "history.field.subtasks",
  subtask: "history.field.subtask",
  isProcess: "history.field.process",
  flowchart: "history.field.process",
  pmReviewer: "history.field.process",
  signOff: "history.field.process",
};

type Entry = { event: ActivityView; times: number };

/**
 * A task's history: who made it, who moved it, and when.
 *
 * It is the workspace's activity feed narrowed to this task, so nothing new is
 * recorded for it — the events were always written, and only ever shown on the
 * Activity page, where finding one task's trail meant reading everybody's.
 *
 * Sentences are built from the event's type and its `{ field, from, to }`
 * rather than from the stored summary, which is in whatever language the
 * server was speaking when it happened. Ids in that metadata are looked up
 * against the statuses, people and sections already on the page; one that is
 * no longer there is simply left out of the line.
 *
 * Loaded when the task is opened and again whenever the task changes, so a
 * status moved in this view shows up in the list under it.
 */
export function TaskHistory({ task }: { task: TaskView }) {
  const { members, spaces, now } = useTasks();
  const { meta: statusOf, statuses } = useStatusMeta();
  const { t, f } = useI18n();

  const [events, setEvents] = useState<ActivityView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);

  // Everything a write to this task can change that the history would show.
  const version = `${task.updatedAt}|${task.status}|${task.subtasks.length}`;
  useEffect(() => {
    let cancelled = false;
    void fetchTaskHistory(task.id).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setEvents(result.data);
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [task.id, version]);

  /**
   * A document is saved as it is typed, and each save is an "updated the
   * task". A run of those by one person on one day is one line with a count.
   */
  const entries = useMemo(() => {
    const merged: Entry[] = [];
    for (const event of events ?? []) {
      const last = merged[merged.length - 1];
      if (
        last &&
        plain(event) &&
        plain(last.event) &&
        last.event.actor?.id === event.actor?.id &&
        new Date(last.event.createdAt).toDateString() === new Date(event.createdAt).toDateString()
      ) {
        last.times += 1;
      } else {
        merged.push({ event, times: 1 });
      }
    }
    return merged;
  }, [events]);

  const memberName = (id: unknown) =>
    typeof id === "string" ? (members.find((member) => member.id === id)?.name ?? null) : null;

  function sentence(event: ActivityView): string {
    const field = event.metadata?.field;
    if (typeof field === "string" && FIELD_LINES[field]) return t(FIELD_LINES[field]);
    const type = LINES.has(event.type) ? event.type : "TASK_UPDATED";
    return t(`history.line.${type}` as TranslationKey);
  }

  /** The values that changed, as `from → to`, where the event recorded them. */
  function change(event: ActivityView): string | null {
    const meta = event.metadata;
    if (!meta || typeof meta.field !== "string") return null;
    const arrow = (from: string | null, to: string | null) =>
      to === null ? null : from === null ? `→ ${to}` : `${from} → ${to}`;

    switch (meta.field) {
      case "status": {
        const name = (key: unknown) =>
          typeof key === "string" && statuses.some((status) => status.key === key)
            ? statusOf(key).label
            : null;
        return arrow(name(meta.from), name(meta.to));
      }
      case "priority": {
        const name = (value: unknown) =>
          TASK_PRIORITIES.includes(value as TaskPriority)
            ? t(`priority.${value as TaskPriority}.label`)
            : null;
        return arrow(name(meta.from), name(meta.to));
      }
      case "owner":
        return arrow(
          meta.from ? memberName(meta.from) : null,
          meta.to ? memberName(meta.to) : t("history.nobody"),
        );
      case "assignees": {
        const before = Array.isArray(meta.from) ? meta.from : [];
        const after = Array.isArray(meta.to) ? meta.to : [];
        const names = (ids: unknown[]) => ids.map(memberName).filter(Boolean).join(", ");
        const added = names(after.filter((id) => !before.includes(id)));
        const removed = names(before.filter((id) => !after.includes(id)));
        return (
          [
            added && t("history.added", { names: added }),
            removed && t("history.removed", { names: removed }),
          ]
            .filter(Boolean)
            .join(" · ") || null
        );
      }
      case "space": {
        const name = (id: unknown) =>
          typeof id === "string" ? (spaces.find((space) => space.id === id)?.name ?? null) : null;
        return arrow(
          meta.from ? name(meta.from) : null,
          meta.to ? name(meta.to) : t("history.noSection"),
        );
      }
      case "dueDate":
        return arrow(
          null,
          typeof meta.to === "string" ? f.date(meta.to, now) : t("history.noDeadline"),
        );
      case "subtasks":
        return typeof meta.added === "number" ? `+${meta.added}` : null;
      case "subtask":
        return typeof meta.title === "string" ? meta.title : null;
      default:
        return null;
    }
  }

  const shown = showAll ? entries : entries.slice(0, FOLDED);

  return (
    <section className="px-4 py-3.5">
      <p className="eyebrow mb-2 flex items-center gap-1.5">
        <History className="h-3 w-3" />
        {t("history.heading")}
      </p>

      {events === null ? (
        failed ? (
          <p className="text-2xs text-danger">{t("history.loadFailed")}</p>
        ) : (
          <div className="space-y-2" aria-hidden>
            <div className="h-3 w-4/5 rounded bg-raised" />
            <div className="h-3 w-3/5 rounded bg-raised" />
          </div>
        )
      ) : entries.length === 0 ? (
        <p className="text-2xs text-text-faint">{t("history.empty")}</p>
      ) : (
        <ul className="space-y-2.5">
          {shown.map(({ event, times }) => {
            const detail = change(event);
            return (
              <li key={event.id} className="flex items-start gap-2">
                <Avatar member={event.actor} size="xs" className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-2xs leading-4 text-text-secondary">
                    <span className="font-medium text-text">
                      {event.actor?.name ?? t("activity.someone")}
                    </span>{" "}
                    {sentence(event)}
                    {times > 1 && (
                      <span className="text-text-faint"> {t("history.times", { count: times })}</span>
                    )}
                  </p>
                  {detail && (
                    <p className="mt-0.5 break-words text-2xs leading-4 text-text-muted">{detail}</p>
                  )}
                  <p className="mt-0.5 text-2xs text-text-faint">
                    <RelativeTime value={event.createdAt} />
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {entries.length > FOLDED && (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="mt-2 rounded px-1 py-0.5 text-2xs text-text-faint hover:bg-hover hover:text-text"
        >
          {showAll ? t("history.showLess") : t("history.showAll", { count: entries.length })}
        </button>
      )}
    </section>
  );
}

/** An "updated the task" with nothing more to say about what changed. */
function plain(event: ActivityView): boolean {
  return event.type === "TASK_UPDATED" && typeof event.metadata?.field !== "string";
}
