"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/backend/db";
import {
  assertMeetingInWorkspace,
  assertSpaceInWorkspace,
  requireSessionForAction,
} from "@/backend/auth/guards";
import { getMeeting } from "@/backend/data/meetings";
import { listStatuses } from "@/backend/data/statuses";
import { getTask } from "@/backend/data/tasks";
import { isRetiredProcessStatus } from "@/shared/domain/process";
import { isValidStatus } from "@/shared/domain/statuses";
import { AiNotConfiguredError, analyseTranscript, isAiConfigured } from "@/backend/ai/extract";
import { describeApiKey } from "@/backend/ai/client";
import {
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  type MeetingView,
  type TaskView,
} from "@/shared/domain/types";
import { message } from "@/backend/i18n/message";
import type { TranslationKey } from "@/shared/i18n";
import { fail, guarded, logActivity, ok, parseDateInput, type ActionResult } from "./shared";

/**
 * Runs the model over a stored transcript and records the result as proposals.
 *
 * Nothing here writes to `tasks`. Proposals become tasks only when a person
 * approves them, which is what keeps "AI suggested" and "we agreed" distinct.
 */
export async function analyseMeeting(meetingId: string): Promise<ActionResult<MeetingView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const meeting = await assertMeetingInWorkspace(meetingId, session.workspace.id);

    if (!isAiConfigured()) {
      return fail(
        await message("errors.analysis.needsKey"),
      );
    }

    const transcript = await db.transcript.findUnique({
      where: { meetingId },
      select: { content: true, status: true },
    });

    if (!transcript?.content) {
      return fail(
        await message("errors.analysis.noTranscript"),
      );
    }
    if (transcript.status !== "READY") {
      return fail(await message("errors.analysis.transcriptNotReady"));
    }

    const full = await db.meeting.findUnique({
      where: { id: meetingId },
      select: { title: true, scheduledAt: true, endedAt: true },
    });

    await db.meetingAnalysis.upsert({
      where: { meetingId },
      update: { status: "RUNNING", startedAt: new Date(), failureReason: null, isSample: false },
      create: { meetingId, status: "RUNNING", startedAt: new Date() },
    });
    await db.meeting.update({ where: { id: meetingId }, data: { status: "PROCESSING" } });

    try {
      const result = await analyseTranscript({
        transcript: transcript.content,
        meetingTitle: full?.title ?? meeting.title,
        meetingDate: (full?.endedAt ?? full?.scheduledAt ?? new Date())
          .toISOString()
          .slice(0, 10),
        members: session.workspace.members,
      });

      const analysis = await db.meetingAnalysis.update({
        where: { meetingId },
        data: {
          status: "COMPLETED",
          summary: result.analysis.summary,
          decisions: result.analysis.decisions as never,
          openQuestions: result.analysis.openQuestions as never,
          model: result.model,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          failureReason: null,
          isSample: false,
        },
        select: { id: true },
      });

      // Replace any previous un-reviewed proposals for this meeting. Approved
      // and rejected ones are decisions a person made, so they stay.
      await db.taskProposal.deleteMany({ where: { meetingId, status: "PENDING" } });

      for (const task of result.analysis.tasks) {
        const ownerMemberId = result.resolveOwner(task.ownerKey);
        const unresolvedOwner = ownerMemberId === null;

        await db.taskProposal.create({
          data: {
            meetingId,
            analysisId: analysis.id,
            title: task.title.slice(0, 200),
            description: task.description || null,
            suggestedOwnerMemberId: ownerMemberId,
            ownerEvidence: unresolvedOwner ? "RECOMMENDED" : task.ownerEvidence,
            ownerRationale: task.ownerRationale || null,
            isExplicitCommitment: task.isExplicitCommitment,
            suggestedPriority: task.priority,
            priorityEvidence: task.priorityEvidence,
            priorityRationale: task.priorityRationale || null,
            suggestedDueDate: task.dueDate || null,
            dueDateEvidence: task.dueDateEvidence,
            category: task.category,
            labels: task.labels.slice(0, 3),
            transcriptExcerpt: task.transcriptExcerpt || null,
            blockers: task.blockers,
            dependsOnTitles: task.dependsOnTitles,
            // An unresolved owner always needs a person, whatever the model said.
            needsReview: task.needsReview || unresolvedOwner,
            status: "PENDING",
            isSample: false,
          },
        });
      }

      await db.meeting.update({
        where: { id: meetingId },
        data: { status: result.analysis.tasks.length > 0 ? "REVIEW_REQUIRED" : "COMPLETED" },
      });

      await logActivity({
        workspaceId: session.workspace.id,
        actorMemberId: session.member.id,
        type: "ANALYSIS_COMPLETED",
        summary: `analysed “${meeting.title}” — ${result.analysis.tasks.length} ${
          result.analysis.tasks.length === 1 ? "task" : "tasks"
        } proposed`,
        meetingId,
        metadata: { model: result.model, tasks: result.analysis.tasks.length },
      });
    } catch (error) {
      const reason =
        error instanceof AiNotConfiguredError
          ? error.message
          : error instanceof Anthropic.AuthenticationError
            ? await message("errors.analysis.invalidKey", { key: describeApiKey() })
            : error instanceof Error
            ? error.message
            : await message("errors.analysis.failed");

      await db.meetingAnalysis.update({
        where: { meetingId },
        data: { status: "FAILED", failureReason: reason },
      });
      await db.meeting.update({ where: { id: meetingId }, data: { status: "FAILED" } });
      return fail(reason);
    }

    const view = await getMeeting(meetingId, session.workspace.id);
    if (!view) return fail(await message("errors.meeting.goneShort"));
    refresh();
    return ok(view);
  });
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

const approveInput = z.object({
  proposalId: z.string().min(1),
  /** Human edits applied at approval time; these win over the model's values. */
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  ownerMemberId: z.string().nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  category: z.enum(TASK_CATEGORIES).optional(),
  dueDate: z.string().nullable().optional(),
  /** The section the task is filed in. Absent or null leaves it unfiled. */
  spaceId: z.string().min(1).nullable().optional(),
  /** One of the workspace's statuses. Absent starts it where new work starts. */
  status: z.string().min(1).max(60).optional(),
});

export type ApproveProposalInput = z.input<typeof approveInput>;

export async function approveProposal(
  raw: ApproveProposalInput,
): Promise<ActionResult<TaskView>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const parsed = approveInput.safeParse(raw);
    if (!parsed.success) {
      return fail(await issue(parsed.error.issues[0]?.message, "errors.analysis.approvalInvalid"));
    }
    const input = parsed.data;

    const proposal = await db.taskProposal.findFirst({
      where: { id: input.proposalId, meeting: { workspaceId: session.workspace.id } },
      select: {
        id: true,
        meetingId: true,
        title: true,
        description: true,
        suggestedOwnerMemberId: true,
        suggestedPriority: true,
        suggestedDueDate: true,
        category: true,
        labels: true,
        transcriptExcerpt: true,
        priorityRationale: true,
        dependsOnTitles: true,
        status: true,
        createdTaskId: true,
      },
    });

    if (!proposal) return fail(await message("errors.proposal.gone"));
    if (proposal.status === "APPROVED" && proposal.createdTaskId) {
      const existing = await getTask(proposal.createdTaskId, session.workspace.id);
      if (existing) return ok(existing);
    }

    const ownerMemberId =
      input.ownerMemberId !== undefined ? input.ownerMemberId : proposal.suggestedOwnerMemberId;

    if (ownerMemberId) {
      const member = await db.workspaceMember.findFirst({
        where: { id: ownerMemberId, workspaceId: session.workspace.id },
        select: { id: true },
      });
      if (!member) return fail(await message("errors.member.notInWorkspace"));
    }

    const dueDateValue =
      input.dueDate !== undefined ? input.dueDate : proposal.suggestedDueDate;

    // Where the task lands is the reviewer's call, made on the card: the
    // model heard a conversation, not the team's board.
    if (input.spaceId) await assertSpaceInWorkspace(input.spaceId, session.workspace.id);
    const status = input.status ?? "TODO";
    if (
      isRetiredProcessStatus(status) ||
      !isValidStatus(await listStatuses(session.workspace.id), status)
    ) {
      return fail(await message("errors.status.gone"));
    }

    const task = await db.task.create({
      data: {
        workspaceId: session.workspace.id,
        title: input.title ?? proposal.title,
        description:
          input.description !== undefined ? input.description : proposal.description,
        ownerMemberId,
        creatorMemberId: session.member.id,
        spaceId: input.spaceId ?? null,
        status,
        completedAt: status === "COMPLETED" ? new Date() : null,
        priority: input.priority ?? proposal.suggestedPriority,
        category: input.category ?? proposal.category,
        labels: proposal.labels,
        dueDate: parseDateInput(dueDateValue),
        // Keep what the model wanted, separately from what the human chose.
        aiSuggestedPriority: proposal.suggestedPriority,
        aiPriorityRationale: proposal.priorityRationale,
        isAiGenerated: true,
        // A person approved this, so later re-analysis must not overwrite it.
        confirmedByHuman: true,
        needsReview: false,
        sourceMeetingId: proposal.meetingId,
        sourceExcerpt: proposal.transcriptExcerpt,
      },
      select: { id: true, title: true },
    });

    await db.taskProposal.update({
      where: { id: proposal.id },
      data: {
        status: "APPROVED",
        reviewedByMemberId: session.member.id,
        reviewedAt: new Date(),
        createdTaskId: task.id,
        needsReview: false,
      },
    });

    // Resolve dependencies by title against tasks from the same meeting.
    if (proposal.dependsOnTitles.length > 0) {
      const candidates = await db.task.findMany({
        where: { workspaceId: session.workspace.id, id: { not: task.id } },
        select: { id: true, title: true },
      });
      for (const wanted of proposal.dependsOnTitles) {
        const match = candidates.find(
          (c) => c.title.toLowerCase().trim() === wanted.toLowerCase().trim(),
        );
        if (!match) continue;
        await db.taskDependency.upsert({
          where: { taskId_dependsOnTaskId: { taskId: task.id, dependsOnTaskId: match.id } },
          create: { taskId: task.id, dependsOnTaskId: match.id },
          update: {},
        });
      }
    }

    await logActivity({
      workspaceId: session.workspace.id,
      actorMemberId: session.member.id,
      type: "PROPOSAL_APPROVED",
      summary: `approved “${task.title}” from a meeting`,
      taskId: task.id,
      meetingId: proposal.meetingId,
    });

    await settleMeetingStatus(proposal.meetingId);

    const view = await getTask(task.id, session.workspace.id);
    if (!view) return fail(await message("errors.task.createdNotReadable"));
    refresh();
    return ok(view);
  });
}

export async function rejectProposal(proposalId: string): Promise<ActionResult<undefined>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    const proposal = await db.taskProposal.findFirst({
      where: { id: proposalId, meeting: { workspaceId: session.workspace.id } },
      select: { id: true, title: true, meetingId: true },
    });
    if (!proposal) return fail(await message("errors.proposal.gone"));

    await db.taskProposal.update({
      where: { id: proposalId },
      data: {
        status: "REJECTED",
        reviewedByMemberId: session.member.id,
        reviewedAt: new Date(),
        needsReview: false,
      },
    });

    await logActivity({
      workspaceId: session.workspace.id,
      actorMemberId: session.member.id,
      type: "PROPOSAL_REJECTED",
      summary: `rejected the proposed task “${proposal.title}”`,
      meetingId: proposal.meetingId,
    });

    await settleMeetingStatus(proposal.meetingId);
    refresh();
    return ok(undefined);
  });
}

/**
 * Approves several proposals as the model wrote them, each filed where its
 * card said it should go. Returns how many succeeded.
 */
export async function approveProposals(
  items: { proposalId: string; spaceId?: string | null; status?: string }[],
): Promise<ActionResult<{ approved: number; failed: number }>> {
  return guarded(async () => {
    await requireSessionForAction();
    let approved = 0;
    let failed = 0;
    for (const item of items.slice(0, 50)) {
      const result = await approveProposal({
        proposalId: item.proposalId,
        spaceId: item.spaceId,
        status: item.status,
      });
      if (result.ok) approved++;
      else failed++;
    }
    refresh();
    return ok({ approved, failed });
  });
}

/** Moves a meeting to COMPLETED once nothing is left to review. */
async function settleMeetingStatus(meetingId: string): Promise<void> {
  const pending = await db.taskProposal.count({ where: { meetingId, status: "PENDING" } });
  await db.meeting.update({
    where: { id: meetingId },
    data: { status: pending > 0 ? "REVIEW_REQUIRED" : "COMPLETED" },
  });
}

/** Resolves a Zod issue's key, falling back to a generic message. */
async function issue(key: string | undefined, fallback: TranslationKey): Promise<string> {
  return message((key ?? fallback) as TranslationKey);
}
