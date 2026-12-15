/**
 * Process tasks: drafting a whole one in a single call, attaching screenshots
 * to its steps, and asking for a review.
 *
 * What Claude can do here stops exactly where a person's judgement starts. It
 * can write the goal, draw the flow, add the steps, attach the screens and
 * tell the reviewer the task is ready. It cannot sign anything off: there is
 * no tool for it. A sign-off is a person saying "I looked at this", and a tool
 * call saying it on their behalf would make every sign-off in the app mean
 * less.
 */

import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import { loadProcessTask } from "@/backend/process/access";
import { notifyOfMessage } from "@/backend/notifications/discussion";
import { attachStepScreenshot } from "@/backend/process/screenshots";
import { MAX_IMAGE_BYTES, attachmentUrl, formatBytes } from "@/shared/doc/attachments";
import {
  addFlowEdges,
  addFlowNodes,
  finishFlow,
  flowEdgeInput,
  flowNodeInput,
} from "@/shared/domain/flow-layout";
import { LABEL_MAX, type FlowchartDocument } from "@/shared/domain/flowchart";
import { mentionsIn } from "@/shared/domain/mentions";
import {
  GOAL_MAX,
  SCREENSHOT_CAPTION_MAX,
  SIGN_OFF_HOLDER,
  SIGN_OFF_NAME,
  SIGN_OFFS,
  nextSignOff,
  signOffGaps,
  type ReviewGap,
} from "@/shared/domain/process";
import { MAX_SUBTASKS_PER_TASK, SUBTASK_TITLE_MAX } from "@/shared/domain/subtasks";
import { TASK_PRIORITIES } from "@/shared/domain/types";
import type { McpServerOptions } from "../server";
import {
  actorArg,
  actorFor,
  appPath,
  json,
  linkFor,
  logAll,
  parseDue,
  people,
  resolveMember,
  resolveSection,
  resolveStatus,
  resolveWorkspace,
  statusNames,
  titleArg,
  workspaceArg,
} from "../context";

/** A base64 string for a 5 MB image, with room for its padding. */
const BASE64_MAX = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 16;

/**
 * What an image is, read from its first bytes.
 *
 * The type is never taken from a file name or from what the caller says: this
 * is what the image will later be served back as, so it has to be what the
 * bytes really are.
 */
function sniffImageType(bytes: Uint8Array): string | null {
  const ascii = (at: number, length: number) =>
    String.fromCharCode(...bytes.subarray(at, at + length));
  if (bytes[0] === 0x89 && ascii(1, 3) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (ascii(0, 3) === "GIF") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  if (ascii(4, 4) === "ftyp" && /^avi[fs]$/.test(ascii(8, 4))) return "image/avif";
  return null;
}

export function registerProcessTools(server: McpServer, options: McpServerOptions) {
  server.registerTool(
    "create_process",
    {
      description:
        "Draft a whole process task in one call: the task, its goal, a flowchart, and the steps tied to the flowchart's boxes. It is an ordinary task in whichever section and status you give it, with the process blocks switched on. Steps are chained in order unless arrows say otherwise; add extraBoxes for a decision or a note. Afterwards: attach_step_screenshot for mock screens, then request_review.",
      inputSchema: {
        workspace: workspaceArg,
        title: titleArg,
        goal: z.string().trim().min(1).max(GOAL_MAX).describe("Two or three lines: what this solves, and why."),
        steps: z
          .array(
            z.object({
              title: z.string().trim().min(1).max(SUBTASK_TITLE_MAX).describe("What happens in this step."),
              actor: actorArg.optional(),
              box: z
                .string()
                .trim()
                .min(1)
                .max(LABEL_MAX)
                .optional()
                .describe("A short label for the step's box in the flow. Defaults to the title."),
              id: z
                .string()
                .trim()
                .min(1)
                .max(40)
                .optional()
                .describe('A key to point arrows at, e.g. "pay". Defaults to step_1, step_2, …'),
            }),
          )
          .min(1)
          .max(MAX_SUBTASKS_PER_TASK),
        extraBoxes: z
          .array(flowNodeInput)
          .max(100)
          .optional()
          .describe("Boxes that are not steps: a decision, a start or end, a note."),
        arrows: z
          .array(flowEdgeInput)
          .max(600)
          .optional()
          .describe("Replaces the default chain. Point at step ids (step_1, …) or box ids/labels."),
        section: z
          .string()
          .optional()
          .describe("Any section's name, from list_workspaces: file it where the work belongs. No section if omitted."),
        status: z.string().optional().describe("Status key or label, from list_workspaces. Default TODO."),
        owner: z
          .string()
          .optional()
          .describe('The assignee, who builds it: member name, email or id. Defaults to "me", the configured member.'),
        pmReviewer: z.string().optional().describe("Defaults to the workspace's PM reviewer."),
        description: z.string().max(50_000).optional().describe("Longer notes, in Markdown. The goal stays short."),
        priority: z.enum(TASK_PRIORITIES).optional().describe("Default MEDIUM."),
        dueDate: z.string().optional().describe("yyyy-MM-dd."),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);

      const section = args.section ? await resolveSection(ws.id, args.section) : null;
      const status = args.status ? resolveStatus(await statusNames(ws.id), args.status) : "TODO";

      const owner = args.owner ? await resolveMember(ws.id, args.owner) : actor;
      const pmReviewer = args.pmReviewer ? await resolveMember(ws.id, args.pmReviewer) : null;

      // The flow: a box per step, then whatever else was asked for.
      const doc: FlowchartDocument = { nodes: [], edges: [] };
      const stepBoxes = addFlowNodes(
        doc,
        args.steps.map((step, index) => ({
          id: step.id ?? `step_${index + 1}`,
          kind: "process" as const,
          label: (step.box ?? step.title).slice(0, LABEL_MAX),
        })),
      );
      addFlowNodes(doc, args.extraBoxes ?? []);
      addFlowEdges(
        doc,
        args.arrows ??
          stepBoxes.slice(1).map((box, index) => ({ from: stepBoxes[index]!.id, to: box.id })),
      );
      // Left to right, the way a flow reads inside a task page.
      const document = finishFlow(doc, true, "right");

      const chart = await db.flowchart.create({
        data: {
          workspaceId: ws.id,
          title: args.title,
          description: `The flow of the process “${args.title}”.`,
          document,
          createdByMemberId: actor.id,
          updatedByMemberId: actor.id,
        },
        select: { id: true },
      });

      const created = await db.task.create({
        data: {
          workspaceId: ws.id,
          spaceId: section?.id ?? null,
          isProcess: true,
          title: args.title,
          description: args.description?.trim() || null,
          goal: args.goal,
          flowchartId: chart.id,
          ownerMemberId: owner.id,
          creatorMemberId: actor.id,
          // Null leaves it to the workspace's reviewer, whoever that is later.
          pmReviewerMemberId: pmReviewer?.id ?? null,
          status,
          completedAt: status === "COMPLETED" ? new Date() : null,
          priority: args.priority ?? "MEDIUM",
          dueDate: args.dueDate ? parseDue(args.dueDate) : null,
          // A person asked for it, through Claude: a commitment, not a proposal.
          confirmedByHuman: true,
          subtasks: {
            create: args.steps.map((step, index) => ({
              title: step.title,
              actor: step.actor ?? null,
              flowNodeId: stepBoxes[index]!.id,
              position: (index + 1) * 100,
            })),
          },
        },
        select: { id: true, subtasks: { select: { id: true, title: true }, orderBy: { position: "asc" } } },
      });

      await logAll(ws.id, actor.id, { taskId: created.id }, [
        {
          type: "TASK_CREATED",
          summary: `drafted the process “${args.title}” with ${args.steps.length} steps`,
        },
      ]);

      const task = await loadProcessTask(created.id, ws.id);
      const reviewers = await db.workspaceMember.findMany({
        where: { id: { in: [task?.parties.pmReviewerId, task?.parties.ceoId].filter((id): id is string => Boolean(id)) } },
        select: { id: true, user: { select: { name: true } } },
      });
      const nameOf = (id: string | null | undefined) => reviewers.find((r) => r.id === id)?.user.name ?? null;

      return json({
        created: true,
        as: actor.user.name,
        taskId: created.id,
        ...linkFor(appPath.task(created.id)),
        flowchartId: chart.id,
        ...linkFor(appPath.flowchart(chart.id), "flowchartUrl"),
        section: section?.name ?? null,
        status: (await statusNames(ws.id)).get(status) ?? status,
        assignee: owner.user.name,
        pmReviewer: nameOf(task?.parties.pmReviewerId),
        ceo: nameOf(task?.parties.ceoId),
        steps: created.subtasks.map((step, index) => ({
          id: step.id,
          number: index + 1,
          title: step.title,
          box: stepBoxes[index]!.id,
        })),
        next: [
          "attach_step_screenshot for mock screens (kind: mock)",
          "request_review once the PM should agree the flow",
          ...(task?.parties.pmReviewerId
            ? []
            : ["this workspace has no PM reviewer yet: an administrator sets one with set_process_reviewers"]),
        ],
      });
    },
  );

  server.registerTool(
    "attach_step_screenshot",
    {
      description: `Attach an image to one step of a process, with a caption, marked mock (a drawing of the screen before the build) or real (a capture of what was built — every step needs one before the build can be signed off). Pass the image as ${
        options.localFiles ? "path (a PNG/JPEG/GIF/WebP/AVIF file on this machine) or as imageBase64" : "imageBase64"
      }. Up to ${formatBytes(MAX_IMAGE_BYTES)}. Step ids come from get_task or create_process. Only the task's assignee or PM reviewer may attach.`,
      inputSchema: {
        stepId: z.string(),
        kind: z
          .enum(["mock", "real"])
          .describe("mock before the build; real once the screen exists."),
        caption: z.string().trim().max(SCREENSHOT_CAPTION_MAX).optional().describe("What this screen shows."),
        ...(options.localFiles
          ? { path: z.string().optional().describe("Absolute path to the image file on this machine.") }
          : {}),
        imageBase64: z.string().max(BASE64_MAX).optional().describe("The image itself, base64-encoded."),
        filename: z.string().trim().max(120).optional().describe("A name for the file, when sent as base64."),
      },
    },
    async (args) => {
      const step = await db.subtask.findUnique({
        where: { id: args.stepId },
        select: { id: true, title: true, task: { select: { id: true, workspaceId: true, title: true } } },
      });
      if (!step) throw new Error(`No step ${args.stepId}.`);
      const actor = await actorFor(step.task.workspaceId);

      const path = "path" in args ? (args.path as string | undefined) : undefined;
      if (Boolean(path) === Boolean(args.imageBase64)) {
        throw new Error(
          options.localFiles
            ? "Pass the image as exactly one of path or imageBase64."
            : "Pass the image as imageBase64.",
        );
      }

      let bytes: Uint8Array;
      let filename: string;
      if (path) {
        try {
          bytes = new Uint8Array(await readFile(path));
        } catch {
          // Nothing about the file beyond "could not be read": the reason
          // would describe this machine's disk to whoever is asking.
          throw new Error(`Could not read a file at ${path}.`);
        }
        filename = basename(path);
      } else {
        bytes = new Uint8Array(Buffer.from(args.imageBase64!.replace(/^data:[^,]*,/, ""), "base64"));
        filename = args.filename || "screenshot";
      }

      const mimeType = sniffImageType(bytes);
      if (!mimeType) throw new Error("That is not a PNG, JPEG, GIF, WebP or AVIF image.");

      const { id } = await attachStepScreenshot({
        stepId: step.id,
        actorMemberId: actor.id,
        bytes,
        filename,
        mimeType,
        caption: args.caption,
        kind: args.kind === "mock" ? "MOCK" : "REAL",
      });

      const shot = await db.stepScreenshot.findUniqueOrThrow({
        where: { id },
        select: { attachmentId: true, subtask: { select: { screenshots: { select: { kind: true } } } } },
      });
      const all = shot.subtask.screenshots;
      return json({
        attached: true,
        as: actor.user.name,
        screenshotId: id,
        step: step.title,
        task: step.task.title,
        ...linkFor(appPath.task(step.task.id), "taskUrl"),
        kind: args.kind,
        ...linkFor(attachmentUrl(shot.attachmentId), "imageUrl"),
        stepNowHas: {
          mock: all.filter((s) => s.kind === "MOCK").length,
          real: all.filter((s) => s.kind === "REAL").length,
        },
      });
    },
  );

  server.registerTool(
    "request_review",
    {
      description:
        'Tell a process task\'s reviewer it is ready for the next sign-off. A review is three sign-offs in order — flow (the PM agrees the flow: needs a goal, a flow and steps), build (the PM reviews what was built: also a real screenshot on every step), result (the CEO gives the final approval) — and each is a person\'s to give, in the app. This checks the task has what the next one needs, says what is missing if it does not, and otherwise records the request and, with a note, posts it in the discussion mentioning the reviewer. It never signs anything off, and it does not change the task\'s status.',
      inputSchema: {
        taskId: z.string(),
        signOff: z
          .enum(["flow", "build", "result"])
          .optional()
          .describe("Which sign-off is being asked for. Defaults to the next one; anything else is refused with where the review stands."),
        note: z
          .string()
          .trim()
          .max(2000)
          .optional()
          .describe("A line for the reviewer, posted in the task's discussion with their name mentioned."),
      },
    },
    async ({ taskId, signOff, note }) => {
      const task = await loadProcessTask(taskId);
      if (!task) throw new Error(`No task ${taskId}.`);
      const actor = await actorFor(task.workspaceId);
      if (!task.isProcess) {
        throw new Error(
          `“${task.title}” is not a process task. Make it one with update_task process: true, then ask again.`,
        );
      }

      const next = nextSignOff(task.review);
      const given = SIGN_OFFS.filter((s) => task.review.given[s]).map((s) => SIGN_OFF_NAME[s]);
      if (!next) {
        return json({
          requested: false,
          task: task.title,
          ...linkFor(appPath.task(task.id)),
          message: "All three sign-offs have been given. There is nothing left to ask for.",
        });
      }
      if (signOff && signOff !== SIGN_OFF_NAME[next]) {
        throw new Error(
          `The review of “${task.title}” is waiting on the ${SIGN_OFF_NAME[next]} sign-off (given so far: ${given.join(", ") || "none"}). ` +
            "They are given in order — flow, build, result — by people in the app.",
        );
      }

      const say: Record<ReviewGap, string> = {
        goal: "a goal (update_task goal)",
        flow: "a flow (update_task flowchartId, or create_flowchart first)",
        steps: "at least one step (add_steps)",
        realScreenshots: `a real screenshot on ${task.review.stepsWithoutReal} more step(s) (attach_step_screenshot kind: real)`,
        pm: "a PM reviewer (update_task pmReviewer, or set_process_reviewers)",
        ceo: "someone to give the final approval (set_process_reviewers, an administrator's to set)",
      };
      const gaps = signOffGaps(next, task.review);
      if (gaps.length > 0) {
        return json({
          requested: false,
          task: task.title,
          ...linkFor(appPath.task(task.id)),
          signOff: SIGN_OFF_NAME[next],
          stillNeeds: gaps.map((gap) => say[gap]),
          message: `Not ready for the ${SIGN_OFF_NAME[next]} sign-off yet. Add what is listed, then ask again.`,
        });
      }

      const holderId = SIGN_OFF_HOLDER[next] === "pm" ? task.parties.pmReviewerId : task.parties.ceoId;
      const roster = await people(task.workspaceId);
      const holder = roster.find((person) => person.id === holderId) ?? null;

      if (note && holder) {
        // In the discussion, where a request between two people belongs, and
        // addressed to the reviewer so it reaches their notifications.
        const body = note.includes(`@${holder.name}`) ? note : `@${holder.name} ${note}`;
        const { memberIds } = mentionsIn(body, roster);
        const posted = await db.taskComment.create({
          data: {
            taskId: task.id,
            authorMemberId: actor.id,
            kind: "MESSAGE",
            body,
            mentionedMemberIds: memberIds,
          },
          select: { id: true },
        });
        await notifyOfMessage({
          taskId: task.id,
          commentId: posted.id,
          authorMemberId: actor.id,
          mentionedMemberIds: memberIds,
        });
      }
      await logAll(task.workspaceId, actor.id, { taskId: task.id }, [
        {
          type: "TASK_UPDATED",
          summary: `asked ${holder?.name ?? "the reviewer"} for the ${SIGN_OFF_NAME[next]} sign-off on “${task.title}”`,
          metadata: { field: "review", process: "REQUEST", signOff: next, waitingOn: holderId },
        },
      ]);

      return json({
        requested: true,
        as: actor.user.name,
        task: task.title,
        ...linkFor(appPath.task(task.id)),
        signOff: SIGN_OFF_NAME[next],
        waitingOn: holder?.name ?? null,
        notePosted: Boolean(note && holder),
        note: "The sign-off is a person's to give, in the app; the reviewer sees the task under their notifications. This tool cannot give it.",
      });
    },
  );
}
