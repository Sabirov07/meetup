"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/backend/db";
import { rehomeSharedAttachments } from "@/backend/attachments/rehome";
import { requireSessionForAction } from "@/backend/auth/guards";
import {
  getKnowledgeDoc,
  getKnowledgeDocVersion,
  listKnowledgeDocs,
} from "@/backend/data/knowledge";
import type { KnowledgeDocSummary, KnowledgeDocView } from "@/shared/domain/types";
import { message } from "@/backend/i18n/message";
import type { TranslationKey } from "@/shared/i18n";
import { fail, guarded, logActivity, ok, type ActionResult } from "./shared";

/**
 * Writes for the knowledge library.
 *
 * A page is a workspace-wide document, so there is no owner to check against —
 * any member may read, write and delete one. What is checked, on every call,
 * is that the page belongs to the caller's workspace.
 */

const TITLE_MAX = 200;
const BODY_MAX = 200_000;

/** Confirms a page is in the caller's workspace before it is changed. */
async function assertDocInWorkspace(id: string, workspaceId: string) {
  const doc = await db.knowledgeDoc.findFirst({
    where: { id, workspaceId },
    select: { id: true, title: true, isPinned: true, sourceTask: { select: { id: true } } },
  });
  if (!doc) throw new Error(await message("errors.page.gone"));
  return doc;
}

const createInput = z.object({
  title: z.string().trim().max(TITLE_MAX).optional(),
  body: z.string().max(BODY_MAX).optional(),
  labels: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
});

/**
 * Starts a page.
 *
 * It is created empty and untitled on purpose: the library is written in, not
 * filled in through a form, so the first thing a person should see is a
 * cursor rather than a dialog.
 */
export async function createKnowledgeDoc(
  raw: z.input<typeof createInput> = {},
): Promise<ActionResult<KnowledgeDocView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = createInput.safeParse(raw);
    if (!parsed.success) {
      return fail(await issue(parsed.error.issues[0]?.message, "errors.page.invalid"));
    }

    const title = parsed.data.title?.trim() || (await message("errors.page.untitled"));

    const created = await db.knowledgeDoc.create({
      data: {
        workspaceId: session.workspace.id,
        title,
        body: parsed.data.body ?? null,
        labels: parsed.data.labels ?? [],
        createdByMemberId: session.member.id,
        updatedByMemberId: session.member.id,
      },
      select: { id: true },
    });

    await logActivity({
      workspaceId: session.workspace.id,
      actorMemberId: session.member.id,
      type: "KNOWLEDGE_CREATED",
      summary: `added “${title}” to the library`,
      knowledgeDocId: created.id,
    });

    const doc = await getKnowledgeDoc(created.id, session.workspace.id);
    if (!doc) return fail(await message("errors.page.createdNotReadable"));

    // No `refresh()` here. Every caller opens the new page the moment this
    // returns, and refreshing first makes them wait for a re-render of the
    // screen they are leaving. The library they came from puts the page in
    // its list itself, and re-reads the list whenever it is looked at again.
    return ok(doc);
  });
}

/**
 * A change to one page, where an absent key means "leave it alone".
 *
 * Written out field by field rather than with `.partial()`, which keeps each
 * field's default and would have an autosaved body also clear the labels.
 */
const updateInput = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1, "errors.page.needsTitle").max(TITLE_MAX).optional(),
  body: z.string().max(BODY_MAX).nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  isPinned: z.boolean().optional(),
});

export async function updateKnowledgeDoc(
  raw: z.input<typeof updateInput>,
): Promise<ActionResult<KnowledgeDocView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = updateInput.safeParse(raw);
    if (!parsed.success) {
      return fail(await issue(parsed.error.issues[0]?.message, "errors.page.changeInvalid"));
    }

    const { id, ...changes } = parsed.data;
    const before = await assertDocInWorkspace(id, session.workspace.id);

    // A page saved from a process says what was approved. Its words change
    // when the process is approved again, not by hand; filing it — labels,
    // the pin — is still anyone's to do.
    if (before.sourceTask && (changes.title !== undefined || changes.body !== undefined)) {
      return fail(await message("errors.page.fromProcess"));
    }

    const data: Record<string, unknown> = {};
    if (changes.title !== undefined) data.title = changes.title;
    if (changes.body !== undefined) data.body = changes.body;
    if (changes.labels !== undefined) data.labels = changes.labels;
    if (changes.isPinned !== undefined) data.isPinned = changes.isPinned;

    if (Object.keys(data).length === 0) {
      const unchanged = await getKnowledgeDoc(id, session.workspace.id);
      return unchanged ? ok(unchanged) : fail(await message("errors.page.goneShort"));
    }

    data.updatedByMemberId = session.member.id;
    await db.knowledgeDoc.update({ where: { id }, data });

    // Pinning says something about the library; an edit says something about
    // the page. Only the second is worth a line in the feed, and only once —
    // autosave would otherwise write one entry per pause in typing.
    if (changes.isPinned !== undefined && changes.isPinned !== before.isPinned) {
      await logActivity({
        workspaceId: session.workspace.id,
        actorMemberId: session.member.id,
        type: "KNOWLEDGE_UPDATED",
        summary: changes.isPinned
          ? `pinned “${before.title}” in the library`
          : `unpinned “${before.title}”`,
        knowledgeDocId: id,
      });
    } else if (await isFirstEditToday(id, session.workspace.id)) {
      await logActivity({
        workspaceId: session.workspace.id,
        actorMemberId: session.member.id,
        type: "KNOWLEDGE_UPDATED",
        summary: `edited “${changes.title ?? before.title}”`,
        knowledgeDocId: id,
      });
    }

    const doc = await getKnowledgeDoc(id, session.workspace.id);
    if (!doc) return fail(await message("errors.page.goneShort"));
    refresh();
    return ok(doc);
  });
}

/**
 * True when nobody has recorded an edit to this page in the last few hours.
 *
 * A document is written in passes, and the editor saves on a timer, so one
 * sitting would otherwise fill the activity feed with a dozen identical
 * lines. Collapsing them to the first keeps the feed a history of pages
 * rather than a log of keystrokes.
 */
async function isFirstEditToday(docId: string, workspaceId: string): Promise<boolean> {
  const since = new Date(Date.now() - 4 * 60 * 60 * 1000);
  const recent = await db.activityEvent.findFirst({
    where: {
      workspaceId,
      knowledgeDocId: docId,
      type: "KNOWLEDGE_UPDATED",
      createdAt: { gte: since },
    },
    select: { id: true },
  });
  return recent === null;
}

export async function deleteKnowledgeDoc(id: string): Promise<ActionResult<undefined>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const before = await assertDocInWorkspace(id, session.workspace.id);

    // An image added here may since have been copied into a task or another
    // page; those keep it. Everything else goes with the page.
    await rehomeSharedAttachments({ kind: "knowledge", id }, session.workspace.id);
    await db.knowledgeDoc.delete({ where: { id } });

    // knowledgeDocId is omitted: the row is gone and the FK cascades.
    await logActivity({
      workspaceId: session.workspace.id,
      actorMemberId: session.member.id,
      type: "KNOWLEDGE_DELETED",
      summary: `deleted “${before.title}” from the library`,
    });

    refresh();
    return ok(undefined);
  });
}

/**
 * The library as it stands right now.
 *
 * The client router serves the payload it last fetched for `/knowledge`, so
 * an open library would otherwise keep showing the list as it was when the
 * tab first arrived — missing the page just written in the editor, and every
 * page a colleague has added since. The list asks for itself instead.
 */
export async function fetchKnowledgeDocs(): Promise<ActionResult<KnowledgeDocSummary[]>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    return ok(await listKnowledgeDocs(session.workspace.id));
  });
}

/** One earlier state of a process page, read when someone asks to see it. */
export async function fetchKnowledgeDocVersion(
  versionId: string,
): Promise<ActionResult<{ id: string; title: string; body: string | null; publishedAt: string }>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const version = await getKnowledgeDocVersion(versionId, session.workspace.id);
    return version ? ok(version) : fail(await message("errors.page.goneShort"));
  });
}

/** Resolves a Zod issue's key, falling back to a generic message. */
async function issue(key: string | undefined, fallback: TranslationKey): Promise<string> {
  return message((key ?? fallback) as TranslationKey);
}
