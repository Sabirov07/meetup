/**
 * Process tasks: drafting a whole one in a single call, attaching screenshots
 * to its steps, and asking for a review.
 *
 * What Claude can do here stops exactly where a person's judgement starts. It
 * can write the goal, draw the flow, add the steps, attach the screens and put
 * the task in front of a reviewer. It cannot approve anything: there is no
 * tool for it, and `update_task` refuses to change the status of a process.
 * An approval is a person saying "I looked at this", and a tool call saying it
 * on their behalf would make every approval in the app mean less.
 */

import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/backend/db";
import { loadProcessTask } from "@/backend/process/access";
import { performProcessAction } from "@/backend/process/gates";
import { attachStepScreenshot } from "@/backend/process/screenshots";
import { defaultProcessSection } from "@/backend/process/sections";
import { MAX_IMAGE_BYTES, attachmentUrl, formatBytes } from "@/shared/doc/attachments";
import {
  addFlowEdges,
  addFlowNodes,
  finishFlow,
  flowEdgeInput,
  flowNodeInput,
} from "@/shared/domain/flow-layout";
import { LABEL_MAX, type FlowchartDocument } from "@/shared/domain/flowchart";
import {
  GOAL_MAX,
  SCREENSHOT_CAPTION_MAX,
  STAGE_NAME,
  STAGE_STATUS,
  actionFitsStage,
  type ProcessAction,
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
  resolveMember,
  resolveSection,
  resolveWorkspace,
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
        "Draft a whole process task in one call: the task, its goal, a flowchart, and the steps tied to the flowchart's boxes. It lands in a process section as a Draft, ready for the team to read. Steps are chained in order unless arrows say otherwise; add extraBoxes for a decision or a note. Afterwards: attach_step_screenshot for mock screens, then request_review with stage flow.",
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
          .describe('A process section\'s name. Defaults to the workspace\'s process section, creating "Processes" if there is none.'),
        owner: z
          .string()
          .optional()
          .describe('The author, who builds it: member name, email or id. Defaults to "me", the configured member.'),
        pmReviewer: z.string().optional().describe("Defaults to the section's PM reviewer."),
        description: z.string().max(50_000).optional().describe("Longer notes, in Markdown. The goal stays short."),
        priority: z.enum(TASK_PRIORITIES).optional().describe("Default MEDIUM."),
        dueDate: z.string().optional().describe("yyyy-MM-dd."),
      },
    },
    async (args) => {
      const ws = await resolveWorkspace(args.workspace);
      const actor = await actorFor(ws.id);

      const named = args.section ? await resolveSection(ws.id, args.section) : null;
      if (args.section && !named) throw new Error("A process has to be filed in a process section.");
      const section = named
        ? await db.space.findUniqueOrThrow({
            where: { id: named.id },
            select: { id: true, name: true, isProcess: true, pmReviewerMemberId: true, ceoMemberId: true },
          })
        : await db.space.findUniqueOrThrow({
            where: {
              id: (
                await defaultProcessSection({
                  workspaceId: ws.id,
                  actorMemberId: actor.id,
                  name: "Processes",
                  description: "How things work here: agreed, built, then shown",
                })
              ).id,
            },
            select: { id: true, name: true, isProcess: true, pmReviewerMemberId: true, ceoMemberId: true },
          });
      if (!section.isProcess) {
        throw new Error(
          `"${section.name}" is not a process section. Use manage_section with process: true to make it one, or omit section.`,
        );
      }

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
          spaceId: section.id,
          title: args.title,
          description: args.description?.trim() || null,
          goal: args.goal,
          flowchartId: chart.id,
          ownerMemberId: owner.id,
          creatorMemberId: actor.id,
          pmReviewerMemberId: pmReviewer?.id ?? section.pmReviewerMemberId,
          status: STAGE_STATUS.DRAFT,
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
        section: section.name,
        stage: STAGE_NAME.DRAFT,
        author: owner.user.name,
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
          'request_review with stage "flow" once the team should read it',
          ...(task?.parties.pmReviewerId ? [] : ["this section has no PM reviewer yet: set one with manage_section"]),
        ],
      });
    },
  );

  server.registerTool(
    "attach_step_screenshot",
    {
      description: `Attach an image to one step of a process, with a caption, marked mock (a drawing of the screen before the build) or real (a capture of what was built — what CEO review needs on every step). Pass the image as ${
        options.localFiles ? "path (a PNG/JPEG/GIF/WebP/AVIF file on this machine) or as imageBase64" : "imageBase64"
      }. Up to ${formatBytes(MAX_IMAGE_BYTES)}. Step ids come from get_task or create_process. Only the task's author or PM reviewer may attach.`,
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
        'Move a process task into a review and hand it to its reviewer: "flow" (the PM agrees the flow before the build — needs a goal, a flow and steps), "pm" (the PM reviews the finished build), or "ceo" (back to the CEO after they asked for changes to a build the PM already approved — needs a real screenshot on every step). The reviewer sees it under their notifications. This asks for a review; it never gives one. Only the task\'s author or PM reviewer may ask.',
      inputSchema: {
        taskId: z.string(),
        stage: z.enum(["flow", "pm", "ceo"]),
      },
    },
    async ({ taskId, stage }) => {
      const task = await loadProcessTask(taskId);
      if (!task) throw new Error(`No task ${taskId}.`);
      const actor = await actorFor(task.workspaceId);

      // Asking for the flow to be reviewed again, once it has been agreed, is
      // the "flow changed" move; from a draft it is the first request.
      const action: ProcessAction =
        stage === "pm"
          ? "REQUEST_PM"
          : stage === "ceo"
            ? "REQUEST_CEO"
            : task.stage === "DRAFT" || task.stage === null
              ? "REQUEST_FLOW"
              : "REOPEN";

      // Said here rather than left to the rule's own message, which is
      // written for someone looking at the task: Claude needs to be told
      // where the task is, and so what can be asked for instead.
      const standing = task.stage ?? "DRAFT";
      if (task.isProcess && !actionFitsStage(action, standing)) {
        throw new Error(
          `“${task.title}” is in ${STAGE_NAME[standing]}, and a ${stage === "flow" ? "flow" : stage.toUpperCase()} review cannot be asked for from there. ` +
            "The order is Draft → Flow review → Building → PM review → CEO review → Done; approvals are given by people in the app.",
        );
      }

      const result = await performProcessAction({ taskId, actorMemberId: actor.id, action });
      return json({
        moved: true,
        as: actor.user.name,
        task: task.title,
        ...linkFor(appPath.task(task.id)),
        from: STAGE_NAME[result.from],
        to: STAGE_NAME[result.to],
        waitingOn: result.notified.map((person) => person.name),
        note: "Approval is a person's to give, in the app. This tool cannot approve.",
      });
    },
  );
}
