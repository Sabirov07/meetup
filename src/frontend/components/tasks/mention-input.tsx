"use client";

import { ImagePlus, Sparkles } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { IMAGE_ACCEPT_ATTRIBUTE } from "@/shared/doc/attachments";
import {
  activeMentionQuery,
  applyMention,
  AI_HANDLE,
} from "@/shared/domain/mentions";
import type { MemberSummary } from "@/shared/domain/types";
import { useT } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
import { Avatar } from "@/frontend/components/ui/avatar";
import { Textarea } from "@/frontend/components/ui/field";
import { DraftImages, type CommentImageDraft } from "./comment-images";

/**
 * The discussion composer: a textarea that completes `@`.
 *
 * The picker is anchored to the whole control rather than to the caret. Caret
 * coordinates in a textarea can only be had by mirroring the element into a
 * hidden copy and measuring it, which is a lot of machinery that breaks on
 * every wrap, scroll and font change — and the control it would serve is 50
 * pixels tall in a drawer, where "above the box" is where the list wants to be
 * anyway.
 *
 * The people already on the task come first: a message in a task's thread is
 * most often addressed to whoever wrote it or is doing it. The assistant
 * follows them, and leads again as soon as what is typed matches it — someone
 * who types `@a` is far more often reaching for the thing that answers than
 * for Alex, and that ordering is what makes `@ai` a two-keystroke habit.
 *
 * Given `images`, the box also takes pictures: pasted from the clipboard,
 * dropped onto it, or picked with the button beside `@`. They sit under the
 * text as thumbnails rather than in it as Markdown, because nobody writing a
 * quick message wants to read a file reference in the middle of their sentence.
 */

type Candidate =
  | { kind: "ai"; handle: string }
  | { kind: "member"; handle: string; member: MemberSummary };

export function MentionInput({
  value,
  onChange,
  members,
  priority,
  placeholder,
  disabled,
  onSubmit,
  className,
  autoFocus,
  images,
}: {
  value: string;
  onChange: (next: string) => void;
  members: MemberSummary[];
  /** Member ids to offer first, in this order: the people on the task. */
  priority?: string[];
  placeholder?: string;
  disabled?: boolean;
  /**
   * ↵ (or ⌘↵ / Ctrl+↵), and only when the picker is not using the key. ⇧↵
   * breaks the line. On a touch keyboard ↵ breaks the line too: it has no
   * Shift to hold, and the button beside the box is a thumb away.
   */
  onSubmit?: () => void;
  className?: string;
  autoFocus?: boolean;
  /** The draft's images. Without it the box takes text only. */
  images?: CommentImageDraft;
}) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** A file is being dragged over the box. */
  const [dropping, setDropping] = useState(false);

  const [active, setActive] = useState<{ at: number; query: string } | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  /** Set after an insertion, applied once the new value has rendered. */
  const pendingCaret = useRef<number | null>(null);

  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    const element = ref.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(caret, caret);
  }, [value]);

  const matches = active ? candidatesFor(members, active.query, priority) : [];
  const open = active !== null && matches.length > 0;
  const index = Math.min(highlighted, Math.max(0, matches.length - 1));

  /** Re-reads the caret after anything that can move it. */
  function syncQuery(element: HTMLTextAreaElement) {
    const next = activeMentionQuery(element.value, element.selectionStart ?? 0);
    // The highlight starts over only for a different list. Re-reading the
    // same query — a click, a key that did not type — keeps the row chosen.
    if (next?.at !== active?.at || next?.query !== active?.query) setHighlighted(0);
    setActive(next);
  }

  function insert(candidate: Candidate) {
    if (!active) return;
    const next = applyMention(value, active, candidate.handle);
    pendingCaret.current = next.caret;
    onChange(next.value);
    setActive(null);
  }

  /** The `@` and `@ai` buttons under the box, for anyone not typing it. */
  function appendHandle(handle: string) {
    const element = ref.current;
    const needsSpace = value.length > 0 && !/\s$/.test(value);
    const next = `${value}${needsSpace ? " " : ""}@${handle}${handle ? " " : ""}`;
    pendingCaret.current = next.length;
    onChange(next);
    // Typing `@` by hand opens the picker, so inserting one should too.
    if (!handle) {
      requestAnimationFrame(() => element && syncQuery(element));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (open) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlighted((current) => (current + 1) % matches.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlighted((current) => (current - 1 + matches.length) % matches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insert(matches[index]);
        return;
      }
      if (event.key === "Escape") {
        // Kept off the drawer: this Escape dismissed the picker.
        event.preventDefault();
        event.stopPropagation();
        setActive(null);
        return;
      }
    }

    if (event.key !== "Enter" || !onSubmit) return;
    // An Enter that confirms an IME composition is not a send.
    if (event.nativeEvent.isComposing) return;
    const chord = event.metaKey || event.ctrlKey;
    if (!chord && (event.shiftKey || event.altKey || touchKeyboard())) return;
    event.preventDefault();
    onSubmit();
  }

  return (
    <div
      className={cn("relative", className)}
      onDragOver={
        images
          ? (event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setDropping(true);
            }
          : undefined
      }
      onDragLeave={images ? () => setDropping(false) : undefined}
      onDrop={
        images
          ? (event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              // Always taken: a file the browser is left to handle replaces the page.
              event.preventDefault();
              setDropping(false);
              void images.add([...event.dataTransfer.files]);
            }
          : undefined
      }
    >
      {open && (
        <div
          role="listbox"
          aria-label={t("discussion.mention")}
          className="absolute bottom-full left-0 z-30 mb-1.5 w-full overflow-hidden rounded-lg border border-line-strong bg-overlay p-1 shadow-popover"
        >
          {matches.map((candidate, position) => (
            <button
              key={candidate.kind === "ai" ? "ai" : candidate.member.id}
              type="button"
              role="option"
              aria-selected={position === index}
              // The textarea must keep the caret, so the press never moves focus.
              onMouseDown={(event) => event.preventDefault()}
              // Movement, not entry: a list that opens or reorders under a
              // resting pointer must not take the highlight from the keyboard.
              onMouseMove={() => position !== index && setHighlighted(position)}
              onClick={() => insert(candidate)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left",
                position === index && "bg-accent-dim",
              )}
            >
              {candidate.kind === "ai" ? (
                <span className="tone-accent inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--tone-bg)]">
                  <Sparkles className="h-3 w-3 text-[var(--tone-fg)]" />
                </span>
              ) : (
                <Avatar member={candidate.member} size="md" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-text">
                  {candidate.kind === "ai" ? t("discussion.picker.ai") : candidate.member.name}
                </span>
                <span className="block truncate text-2xs text-text-faint">
                  {candidate.kind === "ai"
                    ? t("discussion.picker.aiHint")
                    : (candidate.member.jobTitle ?? `@${candidate.handle}`)}
                </span>
              </span>
            </button>
          ))}
          <p className="px-1.5 pb-0.5 pt-1 text-2xs text-text-faint">
            {t("discussion.picker.hint")}
          </p>
        </div>
      )}

      <Textarea
        ref={ref}
        value={value}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        aria-expanded={open}
        onChange={(event) => {
          onChange(event.target.value);
          syncQuery(event.target);
        }}
        onClick={(event) => syncQuery(event.currentTarget)}
        onKeyUp={(event) => {
          // Arrow keys move the caret without changing the value. Up and down
          // belong to the picker while it is open, and moved nothing.
          if (open && (event.key === "ArrowUp" || event.key === "ArrowDown")) return;
          if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") {
            syncQuery(event.currentTarget);
          }
        }}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
        onPaste={
          images
            ? (event) => {
                // A screenshot on the clipboard arrives as a file. Anything
                // that is not a picture stays an ordinary paste.
                const files = [...event.clipboardData.files].filter((file) =>
                  file.type.startsWith("image/"),
                );
                if (files.length === 0) return;
                event.preventDefault();
                void images.add(files);
              }
            : undefined
        }
        aria-description={dropping ? t("discussion.image.drop") : undefined}
        className={cn(
          "min-h-[60px] text-xs",
          dropping && "border-accent outline-dashed outline-1 outline-accent",
        )}
      />

      {images && <DraftImages draft={images} />}

      <div className="mt-1.5 flex items-center gap-1">
        <ComposerChip label={t("discussion.mention")} onClick={() => appendHandle("")}>
          @
        </ComposerChip>
        <ComposerChip label={t("discussion.askAi")} onClick={() => appendHandle(AI_HANDLE)}>
          <Sparkles className="h-3 w-3" />
          {t("discussion.askAi")}
        </ComposerChip>
        {images && (
          <>
            <ComposerChip
              label={t("discussion.image.attach")}
              onClick={() => picker.current?.click()}
            >
              <ImagePlus className="h-3 w-3" />
            </ComposerChip>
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
                if (files.length > 0) void images.add(files);
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}

function ComposerChip({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="inline-flex min-h-[22px] items-center gap-1 rounded-[4px] border border-line px-1.5 py-0.5 text-2xs text-text-muted transition-colors hover:border-line-strong hover:text-text"
    >
      {children}
    </button>
  );
}

/**
 * Who the query could mean, best first.
 *
 * A match on the start of a name outranks a match in the middle of it, so
 * `@pet` offers Petrova before Petrov-the-surname-of-someone-else — within that,
 * the roster's own order is kept rather than re-sorted alphabetically, because
 * it is the order these people appear everywhere else in the product. The
 * people in `priority` are moved to the front of their group.
 */
function candidatesFor(
  members: MemberSummary[],
  query: string,
  priority: string[] = [],
): Candidate[] {
  const needle = query.trim().toLowerCase();
  const ai: Candidate[] =
    !needle || AI_HANDLE.startsWith(needle) ? [{ kind: "ai", handle: AI_HANDLE }] : [];

  const rank = (candidate: Candidate) => {
    const at = candidate.kind === "member" ? priority.indexOf(candidate.member.id) : -1;
    return at === -1 ? priority.length : at;
  };
  const first = (list: Candidate[]) =>
    list.filter((c) => rank(c) < priority.length).sort((a, b) => rank(a) - rank(b));
  const rest = (list: Candidate[]) => list.filter((c) => rank(c) === priority.length);

  const starts: Candidate[] = [];
  const contains: Candidate[] = [];

  for (const member of members) {
    const name = member.name.trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    const candidate: Candidate = { kind: "member", handle: name, member };

    if (!needle) {
      starts.push(candidate);
    } else if (
      lower.startsWith(needle) ||
      lower.split(/\s+/).some((part) => part.startsWith(needle))
    ) {
      starts.push(candidate);
    } else if (lower.includes(needle)) {
      contains.push(candidate);
    }
  }

  // With nothing typed the task's people lead; once a query matches the
  // assistant, it does.
  const ordered = needle
    ? [...ai, ...first(starts), ...rest(starts), ...first(contains), ...rest(contains)]
    : [...first(starts), ...ai, ...rest(starts)];
  return ordered.slice(0, 6);
}

/** A device whose main input is touch, so its keyboard has no Shift+Enter. */
function touchKeyboard() {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}
