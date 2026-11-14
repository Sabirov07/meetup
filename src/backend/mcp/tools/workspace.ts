/** The workspace itself: who is in it, its sections and its statuses. */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import {
  CUSTOM_STATUS_PREFIX,
  MAX_CUSTOM_STATUSES,
  STATUS_LABEL_MAX,
  STATUS_POSITION_STEP,
  STATUS_TONES,
} from "@/shared/domain/statuses";
import { ACCENT_TOKENS } from "@/shared/domain/types";
import { actorFor, json, logAll, resolveSection, resolveWorkspace, statusNames, workspaceArg } from "../context";

const SECTION_NAME_MAX = 60;
const SECTION_DESCRIPTION_MAX = 200;
const SECTION_POSITION_STEP = 100;

export function registerWorkspaceTools(server: McpServer) {
  server.registerTool(
    "list_workspaces",
    {
      description:
        "List workspaces with their members, sections and task statuses. Call first to learn the names other tools accept.",
    },
    async () => {
      const rows = await db.workspace.findMany({
        select: {
          id: true,
          name: true,
          members: { select: { id: true, jobTitle: true, user: { select: { name: true, email: true } } } },
          spaces: {
            select: { id: true, name: true, colorToken: true, description: true, _count: { select: { tasks: true } } },
            orderBy: { position: "asc" },
          },
          taskStatuses: { select: { id: true, key: true, label: true, tone: true, builtin: true }, orderBy: { position: "asc" } },
          _count: { select: { tasks: true, knowledgeDocs: true, flowcharts: true, meetings: true } },
        },
      });
      return json(
        rows.map((w) => ({
          id: w.id,
          name: w.name,
          counts: w._count,
          members: w.members.map((m) => ({ id: m.id, name: m.user.name, email: m.user.email, jobTitle: m.jobTitle })),
          sections: w.spaces.map((s) => ({
            id: s.id,
            name: s.name,
            color: s.colorToken,
            description: s.description,
            tasks: s._count.tasks,
          })),
          statuses: w.taskStatuses.map((s) => ({
            id: s.id,
            key: s.key,
            label: s.label || s.key,
            tone: s.tone,
            builtin: s.builtin,
          })),
        })),
      );
    },
  );

  server.registerTool(
    "manage_section",
    {
      description:
        "Create, rename/recolour/describe, or delete a section (a named area of the board such as Front end). Deleting a section never deletes its tasks — they move to No section.",
      inputSchema: {
        action: z.enum(["create", "update", "delete"]),
        workspace: workspaceArg,
        section: z.string().optional().describe("For update/delete: the section's name or id."),
        name: z.string().trim().min(1).max(SECTION_NAME_MAX).optional().describe("Required for create; renames on update."),
        color: z.enum(ACCENT_TOKENS).optional(),
        description: z.string().trim().max(SECTION_DESCRIPTION_MAX).optional().describe('One line about what belongs here; "" clears it.'),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);
      // Checked up front: the unique index would refuse it anyway, but with a database error rather than a sentence.
      const assertNameFree = async (name: string, exceptId?: string) => {
        const clash = await db.space.findFirst({
          where: { workspaceId: ws.id, name, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
          select: { id: true },
        });
        if (clash) throw new Error(`A section called "${name}" already exists.`);
      };

      if (args.action === "create") {
        if (!args.name) throw new Error("A new section needs a name.");
        await assertNameFree(args.name);
        const last = await db.space.findFirst({
          where: { workspaceId: ws.id },
          select: { position: true },
          orderBy: { position: "desc" },
        });
        const created = await db.space.create({
          data: {
            workspaceId: ws.id,
            name: args.name,
            colorToken: args.color ?? "violet",
            description: args.description || null,
            position: (last?.position ?? 0) + SECTION_POSITION_STEP,
            createdByMemberId: actor.id,
          },
          select: { id: true, name: true },
        });
        await logAll(ws.id, actor.id, {}, [
          { type: "SPACE_CREATED", summary: `created the “${args.name}” section`, metadata: { space: args.name } },
        ]);
        return json({ created: true, section: created });
      }

      if (!args.section) throw new Error(`Say which section to ${args.action}.`);
      const before = await resolveSection(ws.id, args.section);
      if (!before) throw new Error("No section is not a section and cannot be changed.");

      if (args.action === "delete") {
        const freedTasks = await db.task.count({ where: { workspaceId: ws.id, spaceId: before.id } });
        await db.space.delete({ where: { id: before.id } });
        await logAll(ws.id, actor.id, {}, [
          { type: "SPACE_DELETED", summary: `deleted the “${before.name}” section`, metadata: { space: before.name } },
        ]);
        return json({ deleted: true, section: before.name, tasksMovedToNoSection: freedTasks });
      }

      const data: Record<string, unknown> = {};
      if (args.name !== undefined) data.name = args.name;
      if (args.color !== undefined) data.colorToken = args.color;
      if (args.description !== undefined) data.description = args.description || null;
      if (Object.keys(data).length === 0) return json({ changed: false, message: "Nothing to change." });
      if (args.name !== undefined) await assertNameFree(args.name, before.id);
      await db.space.update({ where: { id: before.id }, data });
      const renamed = args.name !== undefined && args.name !== before.name;
      await logAll(ws.id, actor.id, {}, [
        {
          type: "SPACE_UPDATED",
          summary: renamed ? `renamed “${before.name}” to “${args.name}”` : `updated the “${before.name}” section`,
          metadata: { space: args.name ?? before.name },
        },
      ]);
      return json({ changed: true, section: args.name ?? before.name });
    },
  );

  server.registerTool(
    "manage_status",
    {
      description:
        "Add, rename/recolour, or delete a custom task status (a board column). The four built-ins (TODO, IN_PROGRESS, BLOCKED, COMPLETED) can only be recoloured. Deleting a status moves its tasks back to TODO.",
      inputSchema: {
        action: z.enum(["create", "update", "delete"]),
        workspace: workspaceArg,
        status: z.string().optional().describe("For update/delete: the status's label, key or id."),
        label: z.string().trim().min(1).max(STATUS_LABEL_MAX).optional().describe("Required for create; renames on update."),
        tone: z.enum(STATUS_TONES).optional().describe("Colour. Default info."),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);
      // Reading the names also gives a workspace made before statuses were rows its four built-ins.
      await statusNames(ws.id);
      const existing = await db.taskStatusDefinition.findMany({
        where: { workspaceId: ws.id },
        select: { id: true, key: true, label: true, builtin: true, position: true },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });

      if (args.action === "create") {
        if (!args.label) throw new Error("A new status needs a label.");
        if (existing.filter((s) => !s.builtin).length >= MAX_CUSTOM_STATUSES) {
          throw new Error(`A workspace holds at most ${MAX_CUSTOM_STATUSES} custom statuses.`);
        }
        // A new stage goes before COMPLETED when COMPLETED is the last column, as in the app.
        const completedAt = existing.findIndex((s) => s.key === "COMPLETED");
        const isLast = completedAt === existing.length - 1 && completedAt > 0;
        const position = isLast
          ? existing[completedAt].position
          : (existing[existing.length - 1]?.position ?? 0) + STATUS_POSITION_STEP;
        const key = CUSTOM_STATUS_PREFIX + Math.random().toString(36).slice(2, 10);
        await db.$transaction(async (tx) => {
          if (isLast) {
            await tx.taskStatusDefinition.update({
              where: { id: existing[completedAt].id },
              data: { position: position + STATUS_POSITION_STEP },
            });
          }
          await tx.taskStatusDefinition.create({
            data: { workspaceId: ws.id, key, label: args.label!, tone: args.tone ?? "info", position },
          });
        });
        await logAll(ws.id, actor.id, {}, [
          { type: "TASK_STATUS_CHANGED", summary: `added the “${args.label}” status`, metadata: { status: args.label } },
        ]);
        return json({ created: true, key, label: args.label });
      }

      if (!args.status) throw new Error(`Say which status to ${args.action}.`);
      const q = args.status.toLowerCase();
      const row = existing.find((s) => s.id === args.status || s.key.toLowerCase() === q || s.label.toLowerCase() === q);
      if (!row) throw new Error(`No status "${args.status}". Known: ${existing.map((s) => s.label || s.key).join(", ")}.`);

      if (args.action === "delete") {
        if (row.builtin) throw new Error(`${row.key} is built in and cannot be deleted.`);
        const moved = await db.$transaction(async (tx) => {
          const result = await tx.task.updateMany({
            where: { workspaceId: ws.id, status: row.key },
            data: { status: "TODO", completedAt: null },
          });
          await tx.taskStatusDefinition.delete({ where: { id: row.id } });
          return result.count;
        });
        await logAll(ws.id, actor.id, {}, [
          {
            type: "TASK_STATUS_CHANGED",
            summary: `removed the “${row.label}” status`,
            metadata: { status: row.label, movedTasks: moved },
          },
        ]);
        return json({ deleted: true, status: row.label, tasksMovedToTodo: moved });
      }

      if (row.builtin && args.label !== undefined) {
        throw new Error(`${row.key} is built in; its name is translated by the app and cannot be changed. Its tone can.`);
      }
      const data = {
        ...(args.label !== undefined ? { label: args.label } : {}),
        ...(args.tone !== undefined ? { tone: args.tone } : {}),
      };
      if (Object.keys(data).length === 0) return json({ changed: false, message: "Nothing to change." });
      await db.taskStatusDefinition.update({ where: { id: row.id }, data });
      return json({ changed: true, status: args.label ?? (row.label || row.key) });
    },
  );
}
