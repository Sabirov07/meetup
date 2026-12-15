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
import { applyProcessFlag } from "@/backend/process/sections";
import {
  actorFor,
  json,
  logAll,
  resolveMember,
  resolveSection,
  resolveWorkspace,
  statusNames,
  workspaceArg,
} from "../context";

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
            select: {
              id: true,
              name: true,
              colorToken: true,
              description: true,
              isProcess: true,
              pmReviewer: { select: { user: { select: { name: true } } } },
              ceo: { select: { user: { select: { name: true } } } },
              _count: { select: { tasks: true } },
            },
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
            // A process section: its tasks hold a goal, a flow, screenshots
            // and review gates, and these two people open the gates.
            ...(s.isProcess
              ? {
                  process: true,
                  pmReviewer: s.pmReviewer?.user.name ?? null,
                  ceo: s.ceo?.user.name ?? null,
                }
              : {}),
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
        "Create, rename/recolour/describe, or delete a section (a named area of the board such as Front end). Deleting a section never deletes its tasks — they move to No section. A section can be made a process section (process: true): its tasks then show a goal, a flow, steps with screenshots and a review, and move through Draft, Flow review, Building, PM review, CEO review and Done; pmReviewer and ceo name who opens its gates. Those three are an administrator's to set.",
      inputSchema: {
        action: z.enum(["create", "update", "delete"]),
        workspace: workspaceArg,
        section: z.string().optional().describe("For update/delete: the section's name or id."),
        name: z.string().trim().min(1).max(SECTION_NAME_MAX).optional().describe("Required for create; renames on update."),
        color: z.enum(ACCENT_TOKENS).optional(),
        description: z.string().trim().max(SECTION_DESCRIPTION_MAX).optional().describe('One line about what belongs here; "" clears it.'),
        process: z
          .boolean()
          .optional()
          .describe("Make this a process section, or turn that off. Open tasks become Drafts when it is turned on; tasks in a review stage go back to To do when it is turned off."),
        pmReviewer: z
          .string()
          .optional()
          .describe('Who reviews this section\'s process tasks by default: member name, email or id; "none" clears.'),
        ceo: z
          .string()
          .optional()
          .describe('Who gives the final approval on this section\'s process tasks; "none" clears.'),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);

      // Naming who can approve is deciding who can approve.
      const touchesProcess =
        args.process !== undefined || args.pmReviewer !== undefined || args.ceo !== undefined;
      if (touchesProcess && actor.role !== "ADMINISTRATOR") {
        throw new Error("Only an administrator can make a section a process section or choose its reviewers.");
      }
      const reviewer = async (ref: string | undefined) =>
        ref === undefined ? undefined : ref.toLowerCase() === "none" ? null : (await resolveMember(ws.id, ref)).id;
      const pmReviewerMemberId = await reviewer(args.pmReviewer);
      const ceoMemberId = await reviewer(args.ceo);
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
            pmReviewerMemberId: pmReviewerMemberId ?? null,
            ceoMemberId: ceoMemberId ?? null,
          },
          select: { id: true, name: true },
        });
        if (args.process) {
          await applyProcessFlag({ spaceId: created.id, workspaceId: ws.id, isProcess: true });
        }
        await logAll(ws.id, actor.id, {}, [
          {
            type: "SPACE_CREATED",
            summary: args.process
              ? `created the “${args.name}” process section`
              : `created the “${args.name}” section`,
            metadata: { space: args.name },
          },
        ]);
        return json({ created: true, section: created, process: Boolean(args.process) });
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
      if (pmReviewerMemberId !== undefined) data.pmReviewerMemberId = pmReviewerMemberId;
      if (ceoMemberId !== undefined) data.ceoMemberId = ceoMemberId;
      const wasProcess =
        (await db.space.findUnique({ where: { id: before.id }, select: { isProcess: true } }))?.isProcess ?? false;
      const flagChanged = args.process !== undefined && args.process !== wasProcess;
      if (Object.keys(data).length === 0 && !flagChanged) {
        return json({ changed: false, message: "Nothing to change." });
      }
      if (args.name !== undefined) await assertNameFree(args.name, before.id);
      if (Object.keys(data).length > 0) await db.space.update({ where: { id: before.id }, data });
      // The flag is written together with what it does to the tasks inside.
      const moved = flagChanged
        ? await applyProcessFlag({ spaceId: before.id, workspaceId: ws.id, isProcess: args.process! })
        : null;
      const renamed = args.name !== undefined && args.name !== before.name;
      await logAll(ws.id, actor.id, {}, [
        {
          type: "SPACE_UPDATED",
          summary: renamed
            ? `renamed “${before.name}” to “${args.name}”`
            : flagChanged
              ? args.process
                ? `made “${before.name}” a process section`
                : `turned the process blocks off for “${before.name}”`
              : `updated the “${before.name}” section`,
          metadata: { space: args.name ?? before.name },
        },
      ]);
      return json({
        changed: true,
        section: args.name ?? before.name,
        ...(moved ? { process: args.process, tasksWhoseStatusChanged: moved.movedTasks } : {}),
      });
    },
  );

  server.registerTool(
    "manage_status",
    {
      description:
        "Add, rename/recolour, or delete a custom task status (a board column). The four built-ins (TODO, IN_PROGRESS, BLOCKED, COMPLETED) can be renamed and recoloured but not deleted. Deleting a status moves its tasks back to TODO.",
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
