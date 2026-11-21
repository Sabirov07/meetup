"use client";

import { Info, Smartphone, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { analyseMeeting } from "@/backend/actions/analysis";
import { createMeeting } from "@/backend/actions/meetings";
import type { AudioLanguage } from "@/shared/domain/audio";
import { useI18n } from "@/frontend/i18n";
import { Button } from "@/frontend/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/field";
import { AudioUploadFields, useAudioUpload } from "@/frontend/components/meetings/use-audio-upload";

/**
 * One step from a recorded call to proposals on the review page: creates a
 * meeting for the call, uploads and transcribes the recording, runs the
 * analysis, then refreshes the page so the proposals appear.
 */
export function UploadCallDialog({
  open,
  onOpenChange,
  aiConfigured,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  aiConfigured: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <UploadCallForm onOpenChange={onOpenChange} aiConfigured={aiConfigured} />
      </DialogContent>
    </Dialog>
  );
}

/** "Call with Vadym.m4a" → "Call with Vadym"; generic device names are ignored. */
function titleFromFilename(name: string): string | null {
  const stem = name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_]+/g, " ").trim();
  if (stem.length < 3) return null;
  if (/^(audio|recording|record|new recording|voice|rec|untitled)[\s\d-]*$/i.test(stem)) return null;
  if (/^[\d\s._-]+$/.test(stem)) return null;
  return stem.slice(0, 160);
}

function UploadCallForm({
  onOpenChange,
  aiConfigured,
}: {
  onOpenChange: (open: boolean) => void;
  aiConfigured: boolean;
}) {
  const { t, f } = useI18n();
  const router = useRouter();
  const [now] = useState(() => new Date());
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState(() =>
    t("review.upload.defaultTitle", { date: f.dateTime(now, now) }),
  );
  const [titleTouched, setTitleTouched] = useState(false);
  const [language, setLanguage] = useState<AudioLanguage>("ru");
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [analysing, setAnalysing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploader = useAudioUpload();
  const busy = creating || uploader.busy || analysing;

  function pickFile(next: File) {
    uploader.reset();
    setError(null);
    setFile(next);
    if (!titleTouched) {
      // The file's own date is usually when the call happened.
      const when = next.lastModified ? new Date(next.lastModified) : now;
      const fromName = titleFromFilename(next.name);
      setTitle(fromName ?? t("review.upload.defaultTitle", { date: f.dateTime(when, now) }));
    }
  }

  async function afterTranscript(id: string) {
    router.refresh();
    if (!aiConfigured) {
      toast.success(t("review.upload.transcribedOnly"), {
        description: t("review.upload.transcribedOnlyDetail"),
      });
      onOpenChange(false);
      return;
    }
    setAnalysing(true);
    const result = await analyseMeeting(id);
    setAnalysing(false);
    router.refresh();
    if (!result.ok) {
      setError(result.error);
      toast.error(t("review.upload.analysisFailed"), { description: result.error });
      return;
    }
    toast.success(t("review.upload.done"), { description: t("review.upload.doneDetail") });
    onOpenChange(false);
  }

  async function submit() {
    if (!file) return;
    setError(null);

    // Re-use the meeting from a failed attempt instead of creating another.
    let id = meetingId;
    if (!id) {
      setCreating(true);
      const created = await createMeeting({
        title: title.trim(),
        mode: "none",
        scheduledAt: new Date(file.lastModified || Date.now()).toISOString(),
        participantMemberIds: [],
        guestEmails: [],
      });
      setCreating(false);
      if (!created.ok) {
        setError(created.error);
        return;
      }
      id = created.data.id;
      setMeetingId(id);
    }

    const meeting = await uploader.upload(id, file, language);
    if (meeting) await afterTranscript(id);
  }

  async function retry() {
    const meeting = await uploader.retry();
    if (meeting && meetingId) await afterTranscript(meetingId);
  }

  const loadingLabel = creating
    ? t("common.saving")
    : analysing
      ? t("review.upload.analysing")
      : uploader.phase.kind === "uploading"
        ? t("audio.uploading", { percent: uploader.phase.percent })
        : t("audio.transcribing");

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("review.upload.title")}</DialogTitle>
        <DialogDescription>{t("review.upload.description")}</DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <div className="tone-info flex items-start gap-2 rounded-md bg-[var(--tone-bg)] px-2.5 py-2">
          <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tone-fg)]" />
          <p className="text-2xs leading-4 text-text-secondary">{t("review.upload.iphone")}</p>
        </div>

        <AudioUploadFields
          file={file}
          onFile={pickFile}
          language={language}
          onLanguage={setLanguage}
          phase={uploader.phase}
          disabled={busy}
        />

        <Field label={t("review.upload.callTitle")} htmlFor="call-title">
          <Input
            id="call-title"
            value={title}
            disabled={busy || Boolean(meetingId)}
            maxLength={160}
            onChange={(event) => {
              setTitleTouched(true);
              setTitle(event.target.value);
            }}
          />
        </Field>

        {analysing && <p className="text-2xs text-text-muted">{t("review.upload.analysing")}</p>}
        {error && <p className="text-2xs leading-4 text-danger">{error}</p>}
        {meetingId && (error || uploader.phase.kind === "failed") && (
          <Link
            href={`/meetings/${meetingId}`}
            className="inline-block text-2xs font-medium text-accent-bright hover:underline"
          >
            {t("review.upload.openMeeting")} →
          </Link>
        )}

        <div className="flex items-start gap-2 px-0.5">
          <Info className="mt-0.5 h-3 w-3 shrink-0 text-text-faint" />
          <p className="text-2xs leading-4 text-text-faint">{t("audio.privacy")}</p>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
          {t("common.cancel")}
        </Button>
        {uploader.canRetry ? (
          <Button variant="primary" onClick={() => void retry()}>
            {t("audio.retry")}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => void submit()}
            loading={busy}
            loadingLabel={loadingLabel}
            disabled={!file || title.trim().length < 3}
          >
            <Upload className="h-3 w-3" />
            {t("review.upload.submit")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
