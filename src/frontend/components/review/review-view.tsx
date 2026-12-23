"use client";

import { CheckCheck, CircleHelp, FileText, Gavel, Mic, Sparkles } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { approveProposals } from "@/backend/actions/analysis";
import type {
  AnalysisView,
  MemberSummary,
  SpaceSummary,
  TaskStatusDef,
} from "@/shared/domain/types";
import { evidenceMeta, transcriptStatusMeta } from "@/shared/domain/labels";
import { useI18n, useTx } from "@/frontend/i18n";
import { Badge, Count } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Checkbox, EmptyState, Tooltip } from "@/frontend/components/ui/feedback";
import { ProposalCard, type ProposalPlacement } from "./proposal-card";
import { UploadCallDialog } from "./upload-call-dialog";

/**
 * AI review.
 *
 * The page is organised so the three kinds of statement never blur together:
 * what was *decided* (settled in the conversation), what is *proposed* (needs
 * a human yes), and what is *unresolved* (a question for a person to answer).
 */
export function ReviewView({
  analyses: initial,
  members,
  spaces,
  statuses,
  aiConfigured,
  speechConfigured,
  serverNow,
}: {
  analyses: AnalysisView[];
  members: MemberSummary[];
  /** Sections and statuses, so each proposal can be filed as it is approved. */
  spaces: SpaceSummary[];
  statuses: TaskStatusDef[];
  aiConfigured: boolean;
  /** Whether call recordings can be transcribed (ELEVENLABS_API_KEY is set). */
  speechConfigured: boolean;
  serverNow: string;
}) {
  const [uploadOpen, setUploadOpen] = useState(false);
  /** Where each card says its task should go, for approving several at once. */
  const [placements, setPlacements] = useState<Record<string, ProposalPlacement>>({});
  const [resolved, setResolved] = useState<Set<string>>(new Set());
  const { t, f } = useI18n();
  const tx = useTx();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const now = useMemo(() => new Date(serverNow), [serverNow]);

  const analyses = initial
    .map((analysis) => ({
      ...analysis,
      proposals: analysis.proposals.filter(
        (p) => p.status === "PENDING" && !resolved.has(p.id),
      ),
    }))
    .filter(
      (analysis) =>
        analysis.proposals.length > 0 ||
        analysis.summary ||
        analysis.status === "FAILED" ||
        analysis.status === "RUNNING",
    );

  const pendingTotal = analyses.reduce((sum, a) => sum + a.proposals.length, 0);

  function resolve(id: string) {
    setResolved((prev) => new Set(prev).add(id));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  async function approveSelected() {
    if (selected.size === 0) return;
    setBulkBusy(true);
    const ids = [...selected];
    const result = await approveProposals(
      ids.map((proposalId) => ({ proposalId, ...placements[proposalId] })),
    );
    setBulkBusy(false);

    if (!result.ok) {
      toast.error(t("review.bulkFailed"), { description: result.error });
      return;
    }
    ids.forEach(resolve);
    toast.success(
      t("review.created", { count: result.data.approved }),
      result.data.failed > 0
        ? { description: t("review.someFailed", { count: result.data.failed }) }
        : undefined,
    );
  }

  return (
    <div className="mx-auto w-full max-w-[64rem] space-y-5 px-3 py-4 sm:px-4 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-[-0.02em] text-text">
            {t("review.heading")}
          </h1>
          <p className="mt-1 max-w-[46rem] text-[13px] leading-5 text-text-muted">
            {t("review.description")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Tooltip content={speechConfigured ? undefined : t("review.upload.notConfigured")}>
            <Button
              variant={selected.size > 0 ? "secondary" : "primary"}
              size="lg"
              onClick={() => setUploadOpen(true)}
              disabled={!speechConfigured}
            >
              <Mic className="h-3.5 w-3.5" />
              <span className="sm:hidden">{t("review.upload.openShort")}</span>
              <span className="hidden sm:inline">{t("review.upload.open")}</span>
            </Button>
          </Tooltip>
          {pendingTotal > 0 && (
            <>
            {selected.size > 0 && (
              <Button
                variant="primary"
                size="lg"
                onClick={() => void approveSelected()}
                loading={bulkBusy}
                loadingLabel={t("review.approving")}
              >
                <CheckCheck className="h-3.5 w-3.5" />
                {t("review.approveSelected", { count: selected.size })}
              </Button>
            )}
            </>
          )}
        </div>
      </header>

      <UploadCallDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        aiConfigured={aiConfigured}
      />

      {/* How to read this page */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-line bg-surface px-3 py-2">
        {(["CONFIRMED", "INFERRED", "RECOMMENDED"] as const).map((level) => (
          <span key={level} className="flex items-center gap-1.5">
            <Badge tone={evidenceMeta[level].tone} variant="outline">
              {t(`evidence.${level}.label`)}
            </Badge>
            <span className="text-2xs text-text-muted">
              {t(`evidence.${level}.description`)}
            </span>
          </span>
        ))}
      </div>

      {!aiConfigured && (
        <div className="tone-warning rounded-lg bg-[var(--tone-bg)] px-3 py-2.5">
          <p className="text-xs font-medium text-[var(--tone-fg)]">{t("review.aiOff.title")}</p>
          <p className="mt-0.5 text-2xs leading-4 text-text-secondary">
            {tx("review.aiOff.body", {
              key: (
                <code className="rounded-[3px] bg-canvas px-1 font-mono">ANTHROPIC_API_KEY</code>
              ),
              file: <code className="rounded-[3px] bg-canvas px-1 font-mono">.env.local</code>,
            })}
          </p>
        </div>
      )}

      {analyses.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface">
          <EmptyState
            icon={Sparkles}
            title={t("review.empty.title")}
            description={t("review.empty.description")}
            action={
              speechConfigured ? (
                <Button variant="primary" size="sm" onClick={() => setUploadOpen(true)}>
                  <Mic className="h-3 w-3" />
                  {t("review.upload.open")}
                </Button>
              ) : (
                <Button variant="secondary" size="sm" asChild>
                  <Link href="/meetings">{t("review.empty.action")}</Link>
                </Button>
              )
            }
          />
        </div>
      ) : (
        analyses.map((analysis) => (
          <section key={analysis.id} className="space-y-3">
            {/* Meeting header */}
            <div className="rounded-xl border border-line bg-surface">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`/meetings/${analysis.meetingId}`}
                      className="text-[13px] font-semibold tracking-[-0.01em] text-text hover:underline"
                    >
                      {analysis.meetingTitle}
                    </Link>
                    {analysis.isSample && (
                      <Tooltip content={t("review.sampleTip")}>
                        <span>
                          <Badge tone="tone-neutral" variant="outline">
                            {t("meetings.sampleData")}
                          </Badge>
                        </span>
                      </Tooltip>
                    )}
                    <Badge tone={transcriptStatusMeta[analysis.transcriptStatus].tone}>
                      {t(`transcriptStatus.${analysis.transcriptStatus}.label`)}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-2xs text-text-faint">
                    {analysis.meetingDate
                      ? f.date(analysis.meetingDate, now)
                      : t("review.noDate")}
                    {analysis.model &&
                      ` · ${t("review.analysedWith", { model: analysis.model })}`}
                  </p>
                </div>

                {analysis.proposals.length > 0 && (
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-2xs text-text-muted">
                    <Checkbox
                      checked={analysis.proposals.every((p) => selected.has(p.id))}
                      onCheckedChange={(value) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          for (const p of analysis.proposals) {
                            if (value) next.add(p.id);
                            else next.delete(p.id);
                          }
                          return next;
                        })
                      }
                    />
                    {t("review.selectAll")}
                  </label>
                )}
              </div>

              {analysis.status === "FAILED" ? (
                <div className="tone-danger px-3 py-2.5">
                  <p className="text-xs font-medium text-[var(--tone-fg)]">
                    {t("meetings.analysisFailed")}
                  </p>
                  <p className="mt-0.5 text-2xs leading-4 text-text-secondary">
                    {analysis.failureReason ?? t("detail.analysisFailedReason")}
                  </p>
                </div>
              ) : analysis.status === "RUNNING" ? (
                <p className="px-3 py-2.5 text-2xs text-text-muted">{t("review.inProgress")}</p>
              ) : (
                <>
                  {analysis.summary && (
                    <div className="px-3 py-2.5">
                      <p className="eyebrow mb-1 flex items-center gap-1.5">
                        <FileText className="h-3 w-3" />
                        {t("detail.summary")}
                      </p>
                      <p className="text-[13px] leading-6 text-text-secondary">
                        {analysis.summary}
                      </p>
                    </div>
                  )}

                  {analysis.decisions.length > 0 && (
                    <div className="border-t border-line px-3 py-2.5">
                      <p className="eyebrow mb-1.5 flex items-center gap-1.5">
                        <Gavel className="h-3 w-3" />
                        {t("detail.decisions")}
                        <Count>{analysis.decisions.length}</Count>
                      </p>
                      <ul className="space-y-2">
                        {analysis.decisions.map((decision, index) => (
                          <li key={index} className="space-y-0.5">
                            <div className="flex items-start gap-1.5">
                              <Badge tone={evidenceMeta[decision.evidence].tone} variant="outline">
                                {t(`evidence.${decision.evidence}.label`)}
                              </Badge>
                              <p className="min-w-0 flex-1 text-2xs leading-5 text-text-secondary">
                                {decision.text}
                              </p>
                            </div>
                            {decision.excerpt && (
                              <p className="pl-1 text-2xs italic leading-4 text-text-faint">
                                “{decision.excerpt}”
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {analysis.openQuestions.length > 0 && (
                    <div className="border-t border-line px-3 py-2.5">
                      <p className="eyebrow mb-1.5 flex items-center gap-1.5">
                        <CircleHelp className="h-3 w-3" />
                        {t("detail.openQuestions")}
                        <Count>{analysis.openQuestions.length}</Count>
                      </p>
                      <ul className="space-y-1.5">
                        {analysis.openQuestions.map((question, index) => (
                          <li key={index}>
                            <p className="text-2xs leading-5 text-text-secondary">
                              {question.text}
                            </p>
                            {question.excerpt && (
                              <p className="text-2xs italic leading-4 text-text-faint">
                                “{question.excerpt}”
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Proposals */}
            {analysis.proposals.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <h3 className="eyebrow">{t("detail.proposedTasks")}</h3>
                  <Count>{analysis.proposals.length}</Count>
                </div>
                {analysis.proposals.map((proposal) => (
                  <ProposalCard
                    key={proposal.id}
                    proposal={proposal}
                    members={members}
                    spaces={spaces}
                    statuses={statuses}
                    onPlacementChange={(id, placement) =>
                      setPlacements((prev) => ({ ...prev, [id]: placement }))
                    }
                    selected={selected.has(proposal.id)}
                    onSelectedChange={(value) =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (value) next.add(proposal.id);
                        else next.delete(proposal.id);
                        return next;
                      })
                    }
                    onResolved={resolve}
                  />
                ))}
              </div>
            )}
          </section>
        ))
      )}
    </div>
  );
}
