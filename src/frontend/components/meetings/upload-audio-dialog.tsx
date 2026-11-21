"use client";

import { FileAudio, Info, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { MeetingView } from "@/shared/domain/types";
import {
  AUDIO_ACCEPT,
  AUDIO_LANGUAGES,
  MAX_AUDIO_BYTES,
  isAcceptedAudio,
  type AudioLanguage,
} from "@/shared/domain/audio";
import { formatBytes } from "@/shared/doc/attachments";
import { useT } from "@/frontend/i18n";
import { Button } from "@/frontend/components/ui/button";
import { Progress } from "@/frontend/components/ui/feedback";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/frontend/components/ui/dialog";
import {
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/frontend/components/ui/field";

/**
 * Upload a call recording and get a transcript back.
 *
 * The file goes up in chunks (each request stays under the hosting platform's
 * body limit), then the server transcribes it with speaker labels and deletes
 * the audio. Works from a phone browser just as well as a laptop.
 */
export function UploadAudioDialog({
  open,
  onOpenChange,
  meeting,
  onTranscribed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meeting: MeetingView;
  onTranscribed: (meeting: MeetingView) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <UploadForm meeting={meeting} onOpenChange={onOpenChange} onTranscribed={onTranscribed} />
      </DialogContent>
    </Dialog>
  );
}

type Phase =
  | { kind: "idle" }
  | { kind: "uploading"; percent: number }
  | { kind: "transcribing" }
  | { kind: "failed"; error: string; uploadId: string | null };

async function errorOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    /* fall through */
  }
  return `HTTP ${response.status}`;
}

function UploadForm({
  meeting,
  onOpenChange,
  onTranscribed,
}: {
  meeting: MeetingView;
  onOpenChange: (open: boolean) => void;
  onTranscribed: (meeting: MeetingView) => void;
}) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState<AudioLanguage>("ru");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const busy = phase.kind === "uploading" || phase.kind === "transcribing";

  const base = `/api/meetings/${encodeURIComponent(meeting.id)}/audio`;

  function pick(next: File | null) {
    setPhase({ kind: "idle" });
    if (!next) return setFile(null);
    if (!isAcceptedAudio(next)) {
      toast.error(t("audio.failed"), { description: t("errors.audio.wrongType") });
      return;
    }
    if (next.size > MAX_AUDIO_BYTES) {
      toast.error(t("audio.failed"), {
        description: t("errors.audio.tooLarge", {
          size: formatBytes(next.size),
          limit: formatBytes(MAX_AUDIO_BYTES),
        }),
      });
      return;
    }
    setFile(next);
  }

  async function transcribe(uploadId: string) {
    setPhase({ kind: "transcribing" });
    const response = await fetch(`${base}/${uploadId}`, { method: "POST" });
    if (!response.ok) {
      setPhase({ kind: "failed", error: await errorOf(response), uploadId });
      return;
    }
    const { meeting: updated } = (await response.json()) as { meeting: MeetingView };
    onTranscribed(updated);
    onOpenChange(false);
  }

  async function start() {
    if (!file) return;
    try {
      setPhase({ kind: "uploading", percent: 0 });
      const begin = await fetch(base, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type,
          byteSize: file.size,
          language,
        }),
      });
      if (!begin.ok) {
        setPhase({ kind: "failed", error: await errorOf(begin), uploadId: null });
        return;
      }
      const { uploadId, chunkBytes, chunkCount } = (await begin.json()) as {
        uploadId: string;
        chunkBytes: number;
        chunkCount: number;
      };

      for (let index = 0; index < chunkCount; index++) {
        const chunk = file.slice(index * chunkBytes, (index + 1) * chunkBytes);
        let response: Response | null = null;
        // A dropped mobile connection should not cost the whole upload.
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            response = await fetch(`${base}/${uploadId}?index=${index}`, {
              method: "PUT",
              headers: { "content-type": "application/octet-stream" },
              body: chunk,
            });
            if (response.ok || response.status < 500) break;
          } catch {
            response = null;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
        }
        if (!response?.ok) {
          setPhase({
            kind: "failed",
            error: response ? await errorOf(response) : t("errors.audio.incomplete"),
            uploadId: null,
          });
          return;
        }
        setPhase({ kind: "uploading", percent: Math.round(((index + 1) / chunkCount) * 100) });
      }

      await transcribe(uploadId);
    } catch {
      setPhase({ kind: "failed", error: t("errors.audio.incomplete"), uploadId: null });
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("audio.title")}</DialogTitle>
        <DialogDescription>{t("audio.description", { title: meeting.title })}</DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <Field label={t("audio.file")} hint={t("audio.formats", { limit: formatBytes(MAX_AUDIO_BYTES) })}>
          <input
            ref={inputRef}
            type="file"
            accept={AUDIO_ACCEPT}
            className="sr-only"
            onChange={(event) => pick(event.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="flex w-full items-center gap-2.5 rounded-lg border border-dashed border-line-strong bg-canvas px-3 py-3 text-left transition-colors hover:bg-hover disabled:opacity-60"
          >
            <FileAudio className="h-4 w-4 shrink-0 text-text-faint" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] text-text">
                {file ? file.name : t("audio.choose")}
              </span>
              {file && <span className="text-2xs text-text-faint">{formatBytes(file.size)}</span>}
            </span>
          </button>
        </Field>

        <Field label={t("audio.language")}>
          <Select
            value={language}
            onValueChange={(value) => setLanguage(value as AudioLanguage)}
            disabled={busy}
          >
            <SelectTrigger>{t(`audio.lang.${language}`)}</SelectTrigger>
            <SelectContent>
              {AUDIO_LANGUAGES.map((code) => (
                <SelectItem key={code} value={code}>
                  {t(`audio.lang.${code}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {phase.kind === "uploading" && (
          <div className="space-y-1.5">
            <Progress value={phase.percent} aria-label={t("audio.uploading", { percent: phase.percent })} />
            <p className="text-2xs text-text-muted">{t("audio.uploading", { percent: phase.percent })}</p>
          </div>
        )}
        {phase.kind === "transcribing" && (
          <p className="text-2xs text-text-muted">{t("audio.transcribing")}</p>
        )}
        {phase.kind === "failed" && (
          <p className="text-2xs leading-4 text-danger">{phase.error}</p>
        )}

        <div className="tone-info flex items-start gap-2 rounded-md bg-[var(--tone-bg)] px-2.5 py-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tone-fg)]" />
          <p className="text-2xs leading-4 text-text-secondary">{t("audio.privacy")}</p>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
          {t("common.cancel")}
        </Button>
        {phase.kind === "failed" && phase.uploadId ? (
          <Button variant="primary" onClick={() => void transcribe(phase.uploadId!)}>
            {t("audio.retry")}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => void start()}
            loading={busy}
            loadingLabel={
              phase.kind === "uploading"
                ? t("audio.uploading", { percent: phase.percent })
                : t("audio.transcribing")
            }
            disabled={!file}
          >
            <Upload className="h-3 w-3" />
            {t("audio.submit")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
