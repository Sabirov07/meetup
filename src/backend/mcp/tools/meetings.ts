/**
 * Meetings: scheduling them, moving them through their lifecycle, and giving
 * them a transcript.
 *
 * Two things stay in the app on purpose. Creating a Google Meet needs the
 * signed-in person's own Google grant, so a meeting made here takes a pasted
 * Meet link or none. And analysing a transcript into proposals is the app's
 * Analyse button: those proposals exist to be reviewed by a person before
 * they become commitments — Claude over MCP creates tasks directly instead.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import { MEETING_STATUSES } from "@/shared/domain/types";
import {
  actorFor,
  appPath,
  json,
  linkFor,
  logAll,
  resolveMember,
  resolveWorkspace,
  workspaceArg,
} from "../context";

const TITLE_MAX = 160;
const TRANSCRIPT_MIN = 40;
const TRANSCRIPT_MAX = 400_000;

/** The forms Google hands out for a Meet link. Mirrors `isMeetUrl`, whose module is `server-only`. */
function isMeetUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "meet.google.com" || url.hostname.endsWith(".meet.google.com"));
  } catch {
    return false;
  }
}

function parseWhen(value: string): Date {
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) throw new Error(`"${value}" is not a date and time; use ISO, e.g. 2026-11-20T14:00:00Z.`);
  return when;
}

async function findMeeting(meetingId: string) {
  const meeting = await db.meeting.findUnique({
    where: { id: meetingId },
    select: { id: true, workspaceId: true, title: true, status: true },
  });
  if (!meeting) throw new Error(`No meeting ${meetingId}.`);
  return meeting;
}

const statusLabel = (status: string) => status.toLowerCase().replace(/_/g, " ");

export function registerMeetingTools(server: McpServer) {
  server.registerTool(
    "list_meetings",
    {
      description: "List meetings, most recent first, with their status and whether a transcript and analysis exist.",
      inputSchema: {
        workspace: workspaceArg,
        status: z.enum(MEETING_STATUSES).optional(),
        limit: z.number().int().positive().max(100).optional().describe("Default 30."),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const rows = await db.meeting.findMany({
        where: { workspaceId: ws.id, ...(args.status ? { status: args.status } : {}) },
        select: {
          id: true,
          title: true,
          status: true,
          scheduledAt: true,
          meetUrl: true,
          participants: { select: { displayName: true } },
          transcript: { select: { status: true } },
          analysis: { select: { status: true } },
          _count: { select: { proposals: true, tasks: true } },
        },
        orderBy: [{ scheduledAt: "desc" }, { createdAt: "desc" }],
        take: args.limit ?? 30,
      });
      return json({
        workspace: ws.name,
        meetings: rows.map((m) => ({
          id: m.id,
          title: m.title,
          status: m.status,
          scheduledAt: m.scheduledAt?.toISOString() ?? null,
          meetUrl: m.meetUrl,
          participants: m.participants.map((p) => p.displayName),
          transcript: m.transcript?.status ?? "NOT_REQUESTED",
          analysis: m.analysis?.status ?? null,
          proposals: m._count.proposals,
          tasks: m._count.tasks,
        })),
      });
    },
  );

  server.registerTool(
    "get_meeting",
    {
      description:
        "One meeting in full: participants, notes, the analysis (summary, decisions, open questions), its task proposals and the tasks made from it. The transcript is included only when asked for — it can be long.",
      inputSchema: { meetingId: z.string(), includeTranscript: z.boolean().optional() },
    },
    async ({ meetingId, includeTranscript }) => {
      const m = await db.meeting.findUnique({
        where: { id: meetingId },
        select: {
          id: true,
          title: true,
          status: true,
          source: true,
          scheduledAt: true,
          startedAt: true,
          endedAt: true,
          meetUrl: true,
          notes: true,
          participants: { select: { displayName: true, email: true, memberId: true } },
          transcript: { select: { status: true, content: includeTranscript === true, failureReason: true } },
          analysis: { select: { status: true, summary: true, decisions: true, openQuestions: true, isSample: true } },
          proposals: {
            select: {
              id: true,
              title: true,
              status: true,
              suggestedPriority: true,
              suggestedDueDate: true,
              isExplicitCommitment: true,
              suggestedOwner: { select: { user: { select: { name: true } } } },
            },
          },
          tasks: { select: { id: true, title: true, status: true } },
        },
      });
      if (!m) throw new Error(`No meeting ${meetingId}.`);
      return json({
        ...m,
        ...linkFor(appPath.meeting(meetingId)),
        proposals: m.proposals.map((p) => ({ ...p, suggestedOwner: p.suggestedOwner?.user.name ?? null })),
      });
    },
  );

  server.registerTool(
    "create_meeting",
    {
      description: "Schedule a meeting with workspace members and guests, optionally with a Google Meet link the user pasted.",
      inputSchema: {
        workspace: workspaceArg,
        title: z.string().trim().min(3).max(TITLE_MAX),
        scheduledAt: z.string().optional().describe("ISO date-time. Now if omitted."),
        meetUrl: z.string().trim().optional().describe("An existing https://meet.google.com/… link."),
        participants: z.array(z.string()).max(50).optional().describe("Member names, emails or ids."),
        guestEmails: z.array(z.string().trim().email()).max(50).optional(),
        notes: z.string().max(10_000).optional(),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);
      if (args.meetUrl && !isMeetUrl(args.meetUrl)) throw new Error("That is not a Google Meet link.");
      const members = await Promise.all((args.participants ?? []).map((ref) => resolveMember(ws.id, ref)));
      const unique = [...new Map(members.map((m) => [m.id, m])).values()];

      const meeting = await db.meeting.create({
        data: {
          workspaceId: ws.id,
          title: args.title,
          source: "MANUAL",
          status: args.meetUrl ? "READY_TO_JOIN" : "SCHEDULED",
          scheduledAt: args.scheduledAt ? parseWhen(args.scheduledAt) : new Date(),
          meetUrl: args.meetUrl || null,
          notes: args.notes || null,
          createdByMemberId: actor.id,
          participants: {
            create: [
              ...unique.map((m) => ({
                memberId: m.id,
                displayName: m.user.name,
                email: m.user.email,
                speakerLabel: m.user.name,
              })),
              ...(args.guestEmails ?? []).map((email) => ({ displayName: email.split("@")[0] ?? email, email })),
            ],
          },
        },
        select: { id: true, status: true },
      });
      await logAll(ws.id, actor.id, { meetingId: meeting.id }, [
        { type: "MEETING_CREATED", summary: `scheduled “${args.title}”` },
      ]);
      return json({
        created: true,
        meetingId: meeting.id,
        ...linkFor(appPath.meeting(meeting.id)),
        status: meeting.status,
      });
    },
  );

  server.registerTool(
    "update_meeting",
    {
      description:
        "Change a meeting: title, time, Meet link, notes, status, or add its transcript (pasted text). Saving a transcript moves it to PROCESSING, ready for the app's Analyse button — as in the app.",
      inputSchema: {
        meetingId: z.string(),
        title: z.string().trim().min(3).max(TITLE_MAX).optional(),
        scheduledAt: z.string().optional().describe("ISO date-time."),
        meetUrl: z.string().trim().optional().describe('A Google Meet link, or "" to remove it.'),
        notes: z.string().max(10_000).optional().describe('"" clears them.'),
        status: z.enum(MEETING_STATUSES).optional(),
        transcript: z.string().optional().describe(`The full transcript text, at least ${TRANSCRIPT_MIN} characters.`),
      },
    },
    async (args) => {
      const meeting = await findMeeting(args.meetingId);
      const actor = await actorFor(meeting.workspaceId);
      const did: string[] = [];

      const data: Record<string, unknown> = {};
      if (args.title !== undefined) data.title = args.title;
      if (args.scheduledAt !== undefined) data.scheduledAt = parseWhen(args.scheduledAt);
      if (args.notes !== undefined) data.notes = args.notes || null;
      if (args.meetUrl !== undefined) {
        if (args.meetUrl && !isMeetUrl(args.meetUrl)) throw new Error("That is not a Google Meet link.");
        data.meetUrl = args.meetUrl || null;
      }
      if (args.status !== undefined && args.status !== meeting.status) {
        data.status = args.status;
        if (args.status === "IN_PROGRESS") data.startedAt = new Date();
        if (args.status === "AWAITING_TRANSCRIPT" || args.status === "COMPLETED") data.endedAt = new Date();
      }
      if (Object.keys(data).length > 0) {
        await db.meeting.update({ where: { id: meeting.id }, data });
        did.push(
          args.status !== undefined && args.status !== meeting.status
            ? `marked “${meeting.title}” as ${statusLabel(args.status)}`
            : `updated “${args.title ?? meeting.title}”`,
        );
      }

      if (args.transcript !== undefined) {
        const content = args.transcript.trim();
        if (content.length < TRANSCRIPT_MIN) throw new Error(`A transcript needs at least ${TRANSCRIPT_MIN} characters.`);
        if (content.length > TRANSCRIPT_MAX) throw new Error(`A transcript can be at most ${TRANSCRIPT_MAX} characters.`);
        const fields = { content, status: "READY" as const, source: "MANUAL" as const, fetchedAt: new Date(), failureReason: null };
        await db.transcript.upsert({
          where: { meetingId: meeting.id },
          update: fields,
          create: { meetingId: meeting.id, ...fields },
        });
        await db.meeting.update({
          where: { id: meeting.id },
          data: { status: "PROCESSING", endedAt: meeting.status === "COMPLETED" ? undefined : new Date() },
        });
        await logAll(meeting.workspaceId, actor.id, { meetingId: meeting.id }, [
          { type: "TRANSCRIPT_READY", summary: `added a transcript to “${meeting.title}”`, metadata: { source: "MANUAL" } },
        ]);
      }

      if (did.length > 0) {
        await logAll(meeting.workspaceId, actor.id, { meetingId: meeting.id }, did.map((summary) => ({ type: "MEETING_UPDATED" as const, summary })));
      }
      if (did.length === 0 && args.transcript === undefined) return json({ changed: false, message: "Nothing to change." });
      return json({
        changed: true,
        meetingId: meeting.id,
        ...linkFor(appPath.meeting(meeting.id)),
        transcriptSaved: args.transcript !== undefined,
      });
    },
  );

  server.registerTool(
    "delete_meeting",
    {
      description:
        "Permanently delete a meeting with its transcript, analysis and proposals. Tasks already made from it stay. Cannot be undone — confirm with the user first.",
      inputSchema: { meetingId: z.string() },
    },
    async ({ meetingId }) => {
      const meeting = await findMeeting(meetingId);
      const actor = await actorFor(meeting.workspaceId);
      await db.meeting.delete({ where: { id: meeting.id } });
      await logAll(meeting.workspaceId, actor.id, {}, [
        { type: "MEETING_UPDATED", summary: `deleted the meeting “${meeting.title}”` },
      ]);
      return json({ deleted: true, title: meeting.title });
    },
  );
}
