/** The knowledge library: the workspace's pages, organised by label rather than folder. */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import { rehomeSharedAttachments } from "@/backend/attachments/rehome";
import { actorFor, appPath, json, linkFor, logAll, resolveWorkspace, workspaceArg } from "../context";

const TITLE_MAX = 200;
const BODY_MAX = 200_000;
const labelsArg = z.array(z.string().trim().min(1).max(40)).max(10);

/** One "edited" entry per page per few hours, as in the app: an autosaving editor is not a stream of news. */
const EDIT_QUIET_MS = 4 * 60 * 60 * 1000;

async function findPage(pageId: string) {
  const page = await db.knowledgeDoc.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      workspaceId: true,
      title: true,
      isPinned: true,
      sourceTask: { select: { id: true, title: true } },
    },
  });
  if (!page) throw new Error(`No page ${pageId}.`);
  return page;
}

export function registerLibraryTools(server: McpServer) {
  server.registerTool(
    "list_pages",
    {
      description: "List the knowledge library's pages, pinned first, optionally filtered by label or text in the title or body.",
      inputSchema: {
        workspace: workspaceArg,
        search: z.string().optional(),
        label: z.string().optional(),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const rows = await db.knowledgeDoc.findMany({
        where: {
          workspaceId: ws.id,
          ...(args.label ? { labels: { has: args.label } } : {}),
          ...(args.search
            ? {
                OR: [
                  { title: { contains: args.search, mode: "insensitive" } },
                  { body: { contains: args.search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          title: true,
          labels: true,
          isPinned: true,
          updatedAt: true,
          updatedBy: { select: { user: { select: { name: true } } } },
        },
        orderBy: [{ isPinned: "desc" }, { updatedAt: "desc" }],
      });
      return json({
        workspace: ws.name,
        pages: rows.map((p) => ({
          id: p.id,
          title: p.title,
          labels: p.labels,
          pinned: p.isPinned,
          updatedAt: p.updatedAt.toISOString().slice(0, 16),
          updatedBy: p.updatedBy?.user.name ?? null,
        })),
      });
    },
  );

  server.registerTool(
    "get_page",
    {
      description: "Read one library page in full (Markdown body).",
      inputSchema: { pageId: z.string() },
    },
    async ({ pageId }) => {
      const page = await db.knowledgeDoc.findUnique({
        where: { id: pageId },
        select: {
          id: true,
          title: true,
          body: true,
          labels: true,
          isPinned: true,
          createdAt: true,
          updatedAt: true,
          createdBy: { select: { user: { select: { name: true } } } },
          updatedBy: { select: { user: { select: { name: true } } } },
        },
      });
      if (!page) throw new Error(`No page ${pageId}.`);
      return json({
        ...page,
        ...linkFor(appPath.page(page.id)),
        createdBy: page.createdBy?.user.name ?? null,
        updatedBy: page.updatedBy?.user.name ?? null,
      });
    },
  );

  server.registerTool(
    "create_page",
    {
      description: "Add a page to the knowledge library.",
      inputSchema: {
        workspace: workspaceArg,
        title: z.string().trim().min(1).max(TITLE_MAX),
        body: z.string().max(BODY_MAX).optional().describe("Markdown."),
        labels: labelsArg.optional(),
        pinned: z.boolean().optional(),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);
      const created = await db.knowledgeDoc.create({
        data: {
          workspaceId: ws.id,
          title: args.title,
          body: args.body ?? null,
          labels: args.labels ?? [],
          isPinned: args.pinned ?? false,
          createdByMemberId: actor.id,
          updatedByMemberId: actor.id,
        },
        select: { id: true },
      });
      await logAll(ws.id, actor.id, { knowledgeDocId: created.id }, [
        { type: "KNOWLEDGE_CREATED", summary: `added “${args.title}” to the library` },
      ]);
      return json({ created: true, pageId: created.id, ...linkFor(appPath.page(created.id)), title: args.title });
    },
  );

  server.registerTool(
    "update_page",
    {
      description:
        "Change a library page's title, body, labels or pin. Only the fields passed change. A page saved from an approved process is read-only — its labels and pin can change, its words cannot: change the process in its task, and the page is rewritten when the process is approved again.",
      inputSchema: {
        pageId: z.string(),
        title: z.string().trim().min(1).max(TITLE_MAX).optional(),
        body: z.string().max(BODY_MAX).optional().describe('Replaces the whole body (Markdown); "" clears it.'),
        appendToBody: z.string().max(BODY_MAX).optional().describe("Markdown added to the end of the body instead of replacing it."),
        labels: labelsArg.optional().describe("Replaces the labels."),
        pinned: z.boolean().optional(),
      },
    },
    async (args) => {
      const before = await findPage(args.pageId);
      const actor = await actorFor(before.workspaceId);
      if (
        before.sourceTask &&
        (args.title !== undefined || args.body !== undefined || args.appendToBody !== undefined)
      ) {
        throw new Error(
          `This page was saved from the process “${before.sourceTask.title}” (task ${before.sourceTask.id}) and is read-only. Change the process in that task; the page updates when it is approved again.`,
        );
      }
      const data: Record<string, unknown> = {};
      if (args.title !== undefined) data.title = args.title;
      if (args.body !== undefined) data.body = args.body || null;
      if (args.appendToBody) {
        const current =
          args.body ?? (await db.knowledgeDoc.findUnique({ where: { id: before.id }, select: { body: true } }))?.body ?? "";
        data.body = current ? `${current.trimEnd()}\n\n${args.appendToBody}` : args.appendToBody;
      }
      if (args.labels !== undefined) data.labels = args.labels;
      if (args.pinned !== undefined) data.isPinned = args.pinned;
      if (Object.keys(data).length === 0) return json({ changed: false, message: "Nothing to change." });

      await db.knowledgeDoc.update({ where: { id: before.id }, data: { ...data, updatedByMemberId: actor.id } });

      if (args.pinned !== undefined && args.pinned !== before.isPinned) {
        await logAll(before.workspaceId, actor.id, { knowledgeDocId: before.id }, [
          {
            type: "KNOWLEDGE_UPDATED",
            summary: args.pinned ? `pinned “${before.title}” in the library` : `unpinned “${before.title}”`,
          },
        ]);
      } else {
        const recent = await db.activityEvent.findFirst({
          where: {
            knowledgeDocId: before.id,
            type: "KNOWLEDGE_UPDATED",
            createdAt: { gte: new Date(Date.now() - EDIT_QUIET_MS) },
          },
          select: { id: true },
        });
        if (!recent) {
          await logAll(before.workspaceId, actor.id, { knowledgeDocId: before.id }, [
            { type: "KNOWLEDGE_UPDATED", summary: `edited “${args.title ?? before.title}”` },
          ]);
        }
      }
      return json({
        changed: true,
        pageId: before.id,
        ...linkFor(appPath.page(before.id)),
        title: args.title ?? before.title,
      });
    },
  );

  server.registerTool(
    "delete_page",
    {
      description: "Permanently delete a library page and its images. Cannot be undone — confirm the exact page with the user first.",
      inputSchema: { pageId: z.string() },
    },
    async ({ pageId }) => {
      const page = await findPage(pageId);
      const actor = await actorFor(page.workspaceId);
      // Files a task or another page still shows are handed to it, not deleted.
      await rehomeSharedAttachments({ kind: "knowledge", id: page.id }, page.workspaceId);
      await db.knowledgeDoc.delete({ where: { id: page.id } });
      await logAll(page.workspaceId, actor.id, {}, [
        { type: "KNOWLEDGE_DELETED", summary: `deleted “${page.title}” from the library` },
      ]);
      return json({ deleted: true, title: page.title });
    },
  );
}
