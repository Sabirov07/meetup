"use client";

import {
  ArrowLeft,
  Check,
  Columns2,
  History,
  Lock,
  MoreHorizontal,
  Pencil,
  PenLine,
  Pin,
  PinOff,
  Plus,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  deleteKnowledgeDoc,
  fetchKnowledgeDocVersion,
  updateKnowledgeDoc,
} from "@/backend/actions/knowledge";
import { docStats, isEmptyDoc, toggleCheckboxLine } from "@/shared/doc/markdown";
import type { KnowledgeDocView } from "@/shared/domain/types";
import { useI18n, useTx } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
import { Avatar } from "@/frontend/components/ui/avatar";
import { Button } from "@/frontend/components/ui/button";
import { Tooltip } from "@/frontend/components/ui/feedback";
import { Input } from "@/frontend/components/ui/field";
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
import { RelativeTime } from "@/frontend/components/ui/relative-time";
import { DocContent } from "@/frontend/components/doc/doc-content";
import { DocEditor } from "@/frontend/components/doc/doc-editor";
import { DocStatsLine, SaveBadge } from "@/frontend/components/doc/doc-meta";
import { useAutosavedDoc } from "@/frontend/components/doc/use-autosaved-doc";

/**
 * One page of the knowledge library.
 *
 * The same document editor tasks use, given the width a document deserves:
 * a single reading column, the title as an ordinary input rather than a
 * modal, and labels edited in place. Everything saves itself — there is no
 * Save button here, because a page is written over several sittings and a
 * forgotten click would lose all of them.
 *
 * A page saved from an approved process is the exception. It says what was
 * signed off, so it is read here and changed in the task: the title and the
 * body are locked, and what the page said before each re-approval can be
 * read back. Filing it — its labels, its pin — is still anyone's to do.
 */

/** The radio value for the page as it stands, against a version's id. */
const CURRENT = "__current__";

export function KnowledgeDocPage({ doc: initial }: { doc: KnowledgeDocView }) {
  const router = useRouter();
  const { t, f } = useI18n();
  const tx = useTx();

  const [doc, setDoc] = useState(initial);
  const locked = doc.sourceTask !== null;
  /** An earlier version being read in place of the page as it stands. */
  const [version, setVersion] = useState<{
    id: string;
    title: string;
    body: string | null;
    publishedAt: string;
  } | null>(null);
  const [editing, setEditing] = useState(isEmptyDoc(initial.body) && initial.sourceTask === null);
  const [view, setView] = useState<"write" | "split">("write");
  const [titleDraft, setTitleDraft] = useState(initial.title);
  const [addingLabel, setAddingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");

  const saveBody = useCallback(async (next: string) => {
    const result = await updateKnowledgeDoc({ id: initial.id, body: next.trim() ? next : null });
    if (!result.ok) return result.error;
    setDoc(result.data);
    return null;
  }, [initial.id]);

  const { draft, setDraft, replace, state, flush } = useAutosavedDoc({
    initial: initial.body ?? "",
    save: saveBody,
    errorTitle: "knowledge.saveFailed",
  });

  const stats = docStats(draft);
  const empty = isEmptyDoc(draft);

  async function patch(change: Parameters<typeof updateKnowledgeDoc>[0]) {
    const result = await updateKnowledgeDoc(change);
    if (result.ok) setDoc(result.data);
    else toast.error(t("knowledge.saveChangeFailed"), { description: result.error });
    return result.ok;
  }

  function commitTitle() {
    const next = titleDraft.trim();
    if (!next || next === doc.title) {
      setTitleDraft(doc.title);
      return;
    }
    void patch({ id: doc.id, title: next });
  }

  function addLabel() {
    const label = labelDraft.trim().toLowerCase();
    setLabelDraft("");
    setAddingLabel(false);
    if (!label || doc.labels.includes(label)) return;
    void patch({ id: doc.id, labels: [...doc.labels, label] });
  }

  async function showVersion(id: string) {
    if (id === CURRENT) {
      setVersion(null);
      return;
    }
    const result = await fetchKnowledgeDocVersion(id);
    if (result.ok) setVersion(result.data);
    else toast.error(t("knowledge.version.loadFailed"), { description: result.error });
  }

  async function remove() {
    const result = await deleteKnowledgeDoc(doc.id);
    if (!result.ok) {
      toast.error(t("knowledge.deleteFailed"), { description: result.error });
      return;
    }
    toast.success(t("knowledge.deleted"), { description: doc.title });
    router.push("/knowledge");
  }

  return (
    <div className="mx-auto w-full max-w-[52rem] px-3 py-4 sm:px-4 lg:px-6">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Link
          href="/knowledge"
          className="flex items-center gap-1.5 text-2xs text-text-muted transition-colors hover:text-text"
        >
          <ArrowLeft className="h-3 w-3" />
          {t("knowledge.heading")}
        </Link>

        <div className="flex items-center gap-1.5">
          {!locked && <SaveBadge state={state} />}
          {doc.versions.length > 0 && (
            <Menu>
              <MenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label={t("knowledge.version.menu")}>
                  <History className="h-3.5 w-3.5" />
                  {t(version ? "knowledge.version.earlier" : "knowledge.version.current")}
                </Button>
              </MenuTrigger>
              <MenuContent>
                <MenuLabel>{t("knowledge.version.menu")}</MenuLabel>
                <MenuRadioGroup
                  value={version?.id ?? CURRENT}
                  onValueChange={(value) => void showVersion(value)}
                >
                  <MenuRadioItem value={CURRENT}>
                    {t("knowledge.version.currentSince", {
                      date: f.date(doc.versions[0]!.replacedAt, new Date(doc.updatedAt)),
                    })}
                  </MenuRadioItem>
                  {doc.versions.map((entry) => (
                    <MenuRadioItem key={entry.id} value={entry.id}>
                      {t("knowledge.version.from", {
                        date: f.date(entry.publishedAt, new Date(doc.updatedAt)),
                      })}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          )}
          <Tooltip
            content={t(doc.isPinned ? "knowledge.unpinFromTop" : "knowledge.pinToTop")}
          >
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t(
                doc.isPinned ? "knowledge.unpinThisPage" : "knowledge.pinThisPage",
              )}
              aria-pressed={doc.isPinned}
              onClick={() => void patch({ id: doc.id, isPinned: !doc.isPinned })}
              className={cn(doc.isPinned && "text-accent-bright")}
            >
              <Pin className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
          <Menu>
            <MenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("knowledge.pageActions")}>
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
            </MenuTrigger>
            <MenuContent>
              {!locked && (
                <MenuItem onSelect={() => setEditing((value) => !value)}>
                  <Pencil className="h-3.5 w-3.5" />
                  {t(editing ? "knowledge.stopEditing" : "knowledge.editPage")}
                </MenuItem>
              )}
              <MenuItem onSelect={() => void patch({ id: doc.id, isPinned: !doc.isPinned })}>
                {doc.isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                {t(doc.isPinned ? "knowledge.unpin" : "knowledge.pinToTop")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem destructive onSelect={remove}>
                <Trash2 className="h-3.5 w-3.5" />
                {t("knowledge.deletePage")}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>

      {/* Title. An input rather than a dialog: a page is renamed far more
          often than it is created, and a rename should cost one click. */}
      <input
        value={version ? version.title : titleDraft}
        readOnly={locked}
        onChange={(event) => setTitleDraft(event.target.value)}
        onBlur={locked ? undefined : commitTitle}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setTitleDraft(doc.title);
            event.currentTarget.blur();
          }
        }}
        aria-label={t("knowledge.pageTitle")}
        placeholder={t("knowledge.untitled")}
        className={cn(
          "-mx-2 w-[calc(100%+1rem)] rounded-md bg-transparent px-2 py-1 text-xl font-semibold tracking-[-0.02em] text-text outline-none transition-colors placeholder:text-text-faint",
          !locked && "hover:bg-hover focus:bg-hover",
        )}
      />

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 px-0.5 text-2xs text-text-faint">
        {doc.updatedBy && <Avatar member={doc.updatedBy} size="xs" />}
        <span>
          {doc.updatedBy
            ? tx("knowledge.editedBy", {
                name: doc.updatedBy.name,
                when: <RelativeTime value={doc.updatedAt} />,
              })
            : tx("knowledge.edited", { when: <RelativeTime value={doc.updatedAt} /> })}
        </span>
        {!empty && (
          <>
            <span aria-hidden>·</span>
            <DocStatsLine stats={stats} />
          </>
        )}
      </div>

      {/* Labels — the library's only filing system. */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Tag className="h-3 w-3 shrink-0 text-text-faint" />
        {doc.labels.map((label) => (
          <span
            key={label}
            className="group/label flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-2xs text-text-muted"
          >
            {label}
            <button
              onClick={() =>
                void patch({ id: doc.id, labels: doc.labels.filter((l) => l !== label) })
              }
              aria-label={t("knowledge.removeLabel", { label })}
              className="text-text-faint opacity-0 transition-opacity hover:text-danger group-hover/label:opacity-100"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </span>
        ))}

        {addingLabel ? (
          <Input
            autoFocus
            value={labelDraft}
            onChange={(event) => setLabelDraft(event.target.value)}
            onBlur={addLabel}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                setLabelDraft("");
                setAddingLabel(false);
              }
            }}
            placeholder={t("knowledge.labelPlaceholder")}
            className="h-6 w-32 text-2xs"
          />
        ) : (
          <button
            onClick={() => setAddingLabel(true)}
            className="flex items-center gap-1 rounded-full border border-dashed border-line-strong px-2 py-0.5 text-2xs text-text-faint transition-colors hover:border-accent hover:text-accent-bright"
          >
            <Plus className="h-2.5 w-2.5" />
            {t("knowledge.addLabel")}
          </button>
        )}
      </div>

      {doc.sourceTask && (
        <div className="mt-3 flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-lg border border-line bg-raised/50 px-3 py-2">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-faint" />
          <p className="min-w-0 flex-1 text-2xs leading-4 text-text-muted">
            {version
              ? t("knowledge.fromProcess.earlier", {
                  date: f.date(version.publishedAt, new Date(doc.updatedAt)),
                })
              : t("knowledge.fromProcess.note")}
          </p>
          <Link
            href={`/all-tasks?task=${encodeURIComponent(doc.sourceTask.id)}`}
            className="shrink-0 text-2xs font-medium text-accent-bright hover:underline"
          >
            {t("knowledge.fromProcess.openTask")}
          </Link>
        </div>
      )}

      <hr className="my-4 border-0 border-t border-line" />

      {locked ? (
        // Read, not written: no editor behind a click, and no checkbox that
        // would quietly rewrite what was approved.
        <DocContent markdown={version ? version.body : doc.body} density="relaxed" />
      ) : editing ? (
        <DocEditor
          value={draft}
          onChange={setDraft}
          attachTo={{ kind: "knowledge", id: doc.id }}
          autoFocus
          view={view}
          minHeight="min-h-[24rem]"
          placeholder={t("knowledge.editorPlaceholder")}
          onSaveRequest={() => {
            setEditing(false);
            flush();
          }}
          onExitRequest={() => {
            setEditing(false);
            flush();
          }}
          toolbarExtras={
            <>
              <Tooltip content={t(view === "split" ? "doc.hidePreview" : "doc.showPreview")}>
                <button
                  type="button"
                  aria-label={t("doc.togglePreview")}
                  aria-pressed={view === "split"}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setView((current) => (current === "split" ? "write" : "split"))}
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded transition-colors",
                    view === "split"
                      ? "bg-accent-dim text-accent-bright"
                      : "text-text-muted hover:bg-hover hover:text-text",
                  )}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  setEditing(false);
                  flush();
                }}
              >
                <Check className="h-3 w-3" />
                {t("common.done")}
              </Button>
            </>
          }
          footer={
            <p className="pt-1.5 text-2xs text-text-faint">
              {tx("doc.expandedHint", {
                slash: <kbd className="font-sans">/</kbd>,
                link: <kbd className="font-sans">⌘K</kbd>,
              })}
            </p>
          }
        />
      ) : empty ? (
        <button
          onClick={() => setEditing(true)}
          className="flex w-full items-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-6 text-left transition-colors hover:border-accent hover:bg-hover"
        >
          <PenLine className="h-4 w-4 shrink-0 text-text-faint" />
          <span className="text-[13px] text-text-faint">
            This page is empty. Write the thing everyone keeps asking about.
          </span>
        </button>
      ) : (
        <div
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("a,button,input,label")) return;
            setEditing(true);
          }}
          className="-mx-2 cursor-text rounded-md px-2 py-1"
        >
          <DocContent
            markdown={draft}
            density="relaxed"
            onToggleCheckbox={(line) => {
              const next = toggleCheckboxLine(draft, line);
              if (next !== draft) replace(next);
            }}
          />
        </div>
      )}
    </div>
  );
}
