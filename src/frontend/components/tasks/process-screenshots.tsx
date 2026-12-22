"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, ChevronLeft, ChevronRight, ImagePlus, Loader2, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  deleteStepScreenshot,
  reorderStepScreenshots,
  updateStepScreenshot,
} from "@/backend/actions/process";
import type { ActionResult } from "@/backend/actions/shared";
import {
  IMAGE_ACCEPT_ATTRIBUTE,
  MAX_IMAGE_BYTES,
  formatBytes,
  isAcceptedImage,
} from "@/shared/doc/attachments";
import {
  MAX_SCREENSHOTS_PER_STEP,
  SCREENSHOT_CAPTION_MAX,
  SCREENSHOT_KINDS,
  type ScreenshotKind,
} from "@/shared/domain/process";
import type { StepScreenshotRef, SubtaskRef, TaskView } from "@/shared/domain/types";
import type { TranslationKey } from "@/shared/i18n";
import { useT } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
import { Button } from "@/frontend/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/frontend/components/ui/dialog";
import { Input } from "@/frontend/components/ui/field";
import { useTasks } from "./task-store";

/**
 * One step's screenshots: the strip under the step, and the full-size view a
 * thumbnail opens.
 *
 * The strip is read left to right, in the order someone arranged it, because
 * a step's screens are a sequence — the form, then the confirmation — and the
 * CEO reads the process mostly from these. Dragging reorders; dropping image
 * files anywhere on the strip adds them.
 *
 * Each one is a mock or the real thing. A mock is welcome while the flow is
 * being agreed; it is marked as one everywhere it appears, so nobody mistakes
 * a drawing for the product.
 */

type Apply = (
  pending: Promise<ActionResult<TaskView>>,
  failure: TranslationKey,
) => Promise<boolean>;

export function StepScreenshots({
  step,
  number,
  canEdit,
  defaultKind,
  apply,
  onOpen,
}: {
  step: SubtaskRef;
  number: number;
  canEdit: boolean;
  /** What a new upload is taken to be, until someone says otherwise. */
  defaultKind: ScreenshotKind;
  apply: Apply;
  /** Opens one at full size, in the viewer the steps share. */
  onOpen: (shotId: string) => void;
}) {
  const { upsertTask } = useTasks();
  const t = useT();
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [dropping, setDropping] = useState(false);
  /** A hand-arranged order, held until the server has it. */
  const [arranged, setArranged] = useState<string[] | null>(null);

  const shots = arranged
    ? [...step.screenshots].sort((a, b) => arranged.indexOf(a.id) - arranged.indexOf(b.id))
    : step.screenshots;
  const full = shots.length + uploading >= MAX_SCREENSHOTS_PER_STEP;

  const sensors = useSensors(
    // Travel before a drag starts, so a click still opens the screenshot.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** One at a time and in the order chosen, so the strip keeps that order. */
  async function upload(files: File[]) {
    const room = MAX_SCREENSHOTS_PER_STEP - shots.length;
    for (const file of files.slice(0, Math.max(0, room))) {
      if (!isAcceptedImage(file.type)) {
        toast.error(t("process.shots.notImage", { name: file.name }));
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error(
          t("errors.upload.tooLarge", {
            name: file.name,
            size: formatBytes(file.size),
            limit: formatBytes(MAX_IMAGE_BYTES),
          }),
        );
        continue;
      }

      setUploading((count) => count + 1);
      try {
        const form = new FormData();
        form.set("file", file);
        form.set("kind", defaultKind);
        const response = await fetch(`/api/steps/${step.id}/screenshots`, {
          method: "POST",
          body: form,
        });
        const payload: unknown = await response.json().catch(() => null);
        if (response.ok && payload) {
          upsertTask(payload as TaskView);
        } else {
          toast.error(t("process.shots.uploadFailed"), {
            description: (payload as { error?: string } | null)?.error,
          });
        }
      } catch {
        toast.error(t("process.shots.uploadFailed"));
      } finally {
        setUploading((count) => count - 1);
      }
    }
    if (files.length > room) toast.message(t("process.shots.full", { max: MAX_SCREENSHOTS_PER_STEP }));
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const ids = shots.map((shot) => shot.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from === -1 || to === -1) return;

    const next = arrayMove(ids, from, to);
    setArranged(next);
    void apply(
      reorderStepScreenshots({ stepId: step.id, orderedIds: next }),
      "tasks.order.saveFailed",
      // Cleared with the task it belongs to, so the strip is never drawn
      // between the two orders. A failure reverts here.
    ).then(() => setArranged(null));
  }

  if (!canEdit && shots.length === 0) {
    return <p className="mt-2 text-2xs text-text-faint sm:pl-7">{t("process.shots.none")}</p>;
  }

  return (
    <div
      className={cn(
        // Indented under the step's title where there is room for it.
        "mt-2 rounded-md transition-colors sm:pl-7",
        dropping && "bg-accent-dim/50 outline-dashed outline-1 outline-accent",
      )}
      onDragOver={
        canEdit
          ? (event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setDropping(true);
            }
          : undefined
      }
      onDragLeave={canEdit ? () => setDropping(false) : undefined}
      onDrop={
        canEdit
          ? (event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setDropping(false);
              void upload([...event.dataTransfer.files]);
            }
          : undefined
      }
    >
      <div className="flex flex-wrap items-start gap-2">
        <DndContext
          // The drawer already sits inside the board's context, and each step
          // has a strip of its own; an id per step keeps them all apart.
          id={`meetup-shots-${step.id}`}
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
        >
          <SortableContext items={shots.map((shot) => shot.id)} strategy={horizontalListSortingStrategy}>
            {shots.map((shot, index) => (
              <Thumbnail
                key={shot.id}
                shot={shot}
                label={t("process.shots.open", { step: number, index: index + 1 })}
                sortable={canEdit}
                onOpen={() => onOpen(shot.id)}
              />
            ))}
          </SortableContext>
        </DndContext>

        {Array.from({ length: uploading }, (_, index) => (
          <div
            key={`uploading-${index}`}
            className="flex h-14 w-[5.5rem] sm:h-16 sm:w-24 items-center justify-center rounded-md border border-line bg-raised"
          >
            <Loader2 className="h-4 w-4 animate-spin text-text-faint" aria-label={t("common.loading")} />
          </div>
        ))}

        {canEdit && !full && (
          <button
            type="button"
            onClick={() => picker.current?.click()}
            className="flex h-14 w-[5.5rem] sm:h-16 sm:w-24 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-line-strong text-2xs text-text-faint transition-colors hover:border-accent hover:text-accent-bright"
          >
            <ImagePlus className="h-4 w-4" />
            {t(defaultKind === "MOCK" ? "process.shots.addMock" : "process.shots.add")}
          </button>
        )}
      </div>

      {canEdit && (
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={IMAGE_ACCEPT_ATTRIBUTE}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            // Cleared so picking the same file twice still fires a change.
            event.target.value = "";
            if (files.length > 0) void upload(files);
          }}
        />
      )}
    </div>
  );
}

function Thumbnail({
  shot,
  label,
  sortable,
  onOpen,
}: {
  shot: StepScreenshotRef;
  label: string;
  sortable: boolean;
  onOpen: () => void;
}) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: shot.id,
    disabled: !sortable,
  });

  return (
    <figure
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("w-[5.5rem] sm:w-24", isDragging && "relative z-10 opacity-80")}
    >
      <button
        type="button"
        // Only a strip that can be rearranged announces itself as sortable.
        {...(sortable ? { ...attributes, ...listeners } : {})}
        onClick={onOpen}
        aria-label={shot.caption ? `${label}: ${shot.caption}` : label}
        className={cn(
          "relative block h-14 w-[5.5rem] sm:h-16 sm:w-24 overflow-hidden rounded-md border bg-canvas transition-colors hover:border-accent",
          // A mock is drawn as a sketch of a screen: dashed, where a capture is solid.
          shot.kind === "MOCK" ? "border-dashed border-line-strong" : "border-line",
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- the bytes
            come from an authenticated route, which the image optimiser
            cannot fetch on the user's behalf. */}
        <img
          src={shot.url}
          alt=""
          loading="lazy"
          draggable={false}
          className="h-full w-full object-cover object-top"
        />
        {shot.kind === "MOCK" && (
          <span className="absolute left-1 top-1 rounded-[3px] bg-black/65 px-1 text-[10px] font-medium leading-4 text-white">
            {t("process.shots.kind.MOCK")}
          </span>
        )}
      </button>
      {shot.caption && (
        <figcaption className="mt-0.5 truncate text-2xs text-text-faint" title={shot.caption}>
          {shot.caption}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * One screenshot at full size, with what it shows and what kind it is.
 *
 * Shared by every step of the process, so the arrows walk the whole process —
 * the last screen of one step leads into the first of the next — rather than
 * stopping at the edge of a step that holds a single screen.
 */
export function StepScreenshotViewer({
  steps,
  viewing,
  canEdit,
  onView,
  apply,
}: {
  steps: SubtaskRef[];
  /** The id of the screenshot being looked at, if one is. */
  viewing: string | null;
  canEdit: boolean;
  onView: (shotId: string | null) => void;
  apply: Apply;
}) {
  const t = useT();
  const all = steps.flatMap((step, index) =>
    step.screenshots.map((screenshot) => ({ screenshot, step: index + 1 })),
  );
  const position = viewing ? all.findIndex((entry) => entry.screenshot.id === viewing) : -1;
  const shot = all[position]?.screenshot ?? null;
  const total = all.length;
  /**
   * Opening a screenshot is for looking at it. Its caption, kind and removal
   * appear only once someone asks to edit, so a tap never lands in a field.
   */
  const [editing, setEditing] = useState(false);
  /**
   * On a phone the screenshot is a card: it follows the finger, tilts as it
   * goes, and past a third of the way it flies off to show the one beneath.
   * `x` is how far it has been dragged; `settling` is on while it animates to
   * rest or off the screen, and off while it is tracking the finger.
   */
  const [card, setCard] = useState({ x: 0, settling: false });
  const swipeFrom = useRef<number | null>(null);
  const onClose = () => {
    setEditing(false);
    setCard({ x: 0, settling: false });
    onView(null);
  };
  // A timer rather than `transitionend`, which never arrives when the browser
  // skips the animation — reduced motion, or a tab in the background.
  useEffect(() => {
    if (!card.settling) return;
    const timer = setTimeout(() => {
      const next = card.x === 0 ? null : all[position + (card.x < 0 ? 1 : -1)];
      setCard({ x: 0, settling: false });
      if (next) onView(next.screenshot.id);
    }, 200);
    return () => clearTimeout(timer);
    // Only the card coming to rest starts this; the list it reads is current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card]);

  /** The screenshot the card would uncover if it left in the way it is heading. */
  const beneath = card.x === 0 ? null : (all[position + (card.x < 0 ? 1 : -1)]?.screenshot ?? null);
  const onStep = (by: -1 | 1) => {
    const next = all[position + by];
    if (next) onView(next.screenshot.id);
  };

  return (
    <Dialog open={shot !== null} onOpenChange={(open) => !open && onClose()}>
      {shot && (
        <DialogContent
          aria-describedby={undefined}
          // Nearly the whole screen on a phone, where every pixel of a
          // screenshot counts; a wide panel with air around it on a desktop.
          className="max-h-[96dvh] w-[calc(100%-1rem)] max-w-[min(80rem,calc(100%-1rem))] bg-canvas p-0 sm:max-h-[92vh] sm:max-w-[min(80rem,calc(100%-3rem))]"
          // Focus stays on the dialog itself, so the arrow keys page from the
          // moment it opens.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          onKeyDown={(event) => {
            // Arrow keys page through the step's screens, unless they are
            // moving a caret in the caption.
            if (event.target instanceof HTMLInputElement) return;
            if (event.key === "ArrowLeft") onStep(-1);
            if (event.key === "ArrowRight") onStep(1);
          }}
        >
          <DialogTitle className="sr-only">
            {shot.caption || t("process.shots.untitled", { index: position + 1 })}
          </DialogTitle>

          <div
            // Sideways movement is the card's; the browser keeps vertical scroll.
            className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center overflow-hidden bg-canvas"
            onTouchStart={(event) => {
              if (event.touches.length !== 1 || card.settling) return;
              swipeFrom.current = event.touches[0]!.clientX;
            }}
            onTouchMove={(event) => {
              if (swipeFrom.current === null) return;
              const travelled = event.touches[0]!.clientX - swipeFrom.current;
              const onward = all[position + (travelled < 0 ? 1 : -1)];
              // With nothing that way the card resists, so the edge is felt.
              setCard({ x: onward ? travelled : travelled / 4, settling: false });
            }}
            onTouchEnd={(event) => {
              if (swipeFrom.current === null) return;
              swipeFrom.current = null;
              // A tap moved nothing, so there is nothing to settle.
              if (card.x === 0) return;
              const width = event.currentTarget.clientWidth;
              const by = card.x < 0 ? 1 : -1;
              if (Math.abs(card.x) > width / 3 && all[position + by]) {
                setCard({ x: -by * width * 1.5, settling: true });
              } else {
                setCard({ x: 0, settling: true });
              }
            }}
            onTouchCancel={() => {
              swipeFrom.current = null;
              setCard((now) => ({ x: 0, settling: now.x !== 0 }));
            }}
          >
            {beneath && (
              // eslint-disable-next-line @next/next/no-img-element -- see Thumbnail.
              <img
                src={beneath.url}
                alt=""
                draggable={false}
                className="absolute inset-0 h-full w-full object-contain"
              />
            )}
            {/* eslint-disable-next-line @next/next/no-img-element -- see Thumbnail. */}
            <img
              // Keyed, so the next screenshot arrives at rest instead of
              // sliding back in from where the last one left.
              key={shot.id}
              src={shot.url}
              alt={shot.caption ?? ""}
              draggable={false}
              style={{
                transform: `translateX(${card.x}px) rotate(${card.x / 24}deg)`,
                transition: card.settling ? "transform 200ms ease-out" : "none",
              }}
              className="relative max-h-[calc(96dvh-3.5rem)] w-full bg-canvas object-contain sm:max-h-[calc(92vh-3.5rem)]"
            />
            {total > 1 && (
              <>
                <PagerButton side="left" disabled={position === 0} onClick={() => onStep(-1)} />
                <PagerButton side="right" disabled={position === total - 1} onClick={() => onStep(1)} />
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
            <span className="shrink-0 text-2xs tabular-nums text-text-faint">
              {t("process.shots.countInStep", {
                step: all[position]?.step ?? 0,
                index: position + 1,
                total,
              })}
            </span>

            {canEdit && editing ? (
              // Keyed by the screenshot, so paging to the next one starts from
              // its caption rather than carrying this one's across.
              <CaptionField key={shot.id} shot={shot} apply={apply} />
            ) : (
              <span className="min-w-0 flex-1 text-xs text-text-secondary">{shot.caption ?? ""}</span>
            )}

            {canEdit && editing ? (
              <div
                role="group"
                aria-label={t("process.shots.kind")}
                className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5"
              >
                {SCREENSHOT_KINDS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={shot.kind === kind}
                    onClick={() => {
                      if (shot.kind === kind) return;
                      void apply(updateStepScreenshot({ id: shot.id, kind }), "detail.saveFailed");
                    }}
                    className={cn(
                      "h-6 rounded-md px-2 text-2xs font-medium transition-colors",
                      shot.kind === kind
                        ? "bg-raised text-text"
                        : "text-text-muted hover:bg-hover hover:text-text",
                    )}
                  >
                    {t(`process.shots.kind.${kind}`)}
                  </button>
                ))}
              </div>
            ) : (
              <span className="shrink-0 text-2xs text-text-muted">
                {t(`process.shots.kind.${shot.kind}`)}
              </span>
            )}

            {canEdit && editing && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("process.shots.delete")}
                onClick={() => {
                  // Move on first, so the dialog never shows a hole where the
                  // deleted screenshot was.
                  if (total > 1) onStep(position === total - 1 ? -1 : 1);
                  else onClose();
                  void apply(deleteStepScreenshot(shot.id), "detail.saveFailed");
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}

            {canEdit && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t(editing ? "common.done" : "process.shots.edit")}
                // Leaving the field first saves what was typed in it.
                onClick={() => setEditing((on) => !on)}
              >
                {editing ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
              </Button>
            )}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

function CaptionField({ shot, apply }: { shot: StepScreenshotRef; apply: Apply }) {
  const t = useT();
  const [draft, setDraft] = useState(shot.caption ?? "");

  function save() {
    const next = draft.trim();
    if (next === (shot.caption ?? "")) return;
    void apply(updateStepScreenshot({ id: shot.id, caption: next || null }), "detail.saveFailed");
  }

  return (
    <Input
      value={draft}
      maxLength={SCREENSHOT_CAPTION_MAX}
      placeholder={t("process.shots.captionPlaceholder")}
      aria-label={t("process.shots.caption")}
      onChange={(event) => setDraft(event.target.value)}
      autoFocus
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
      }}
      className="h-7 min-w-40 flex-1 text-xs"
    />
  );
}

function PagerButton({
  side,
  disabled,
  onClick,
}: {
  side: "left" | "right";
  disabled: boolean;
  onClick: () => void;
}) {
  const t = useT();
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={t(side === "left" ? "process.shots.previous" : "process.shots.next")}
      className={cn(
        "absolute top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition-opacity hover:bg-black/75 disabled:opacity-0",
        side === "left" ? "left-2" : "right-2",
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
