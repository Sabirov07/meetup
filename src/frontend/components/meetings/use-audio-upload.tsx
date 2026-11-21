"use client";

import { FileAudio } from "lucide-react";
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
import { Progress } from "@/frontend/components/ui/feedback";
import {
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/frontend/components/ui/field";

/**
 * Upload a call recording to a meeting and have it transcribed.
 *
 * Shared by the meeting page and the AI review page. The file goes up in
 * chunks (each request stays under the hosting platform's body limit, and a
 * dropped mobile connection retries a chunk instead of the whole file), then
 * the server transcribes it with speaker labels and deletes the audio.
 */

export type UploadPhase =
  | { kind: "idle" }
  | { kind: "uploading"; percent: number }
  | { kind: "transcribing" }
  | { kind: "failed"; error: string; meetingId: string | null; uploadId: string | null };

async function errorOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    /* fall through */
  }
  return `HTTP ${response.status}`;
}

export function useAudioUpload() {
  const t = useT();
  const [phase, setPhase] = useState<UploadPhase>({ kind: "idle" });
  const busy = phase.kind === "uploading" || phase.kind === "transcribing";

  const base = (meetingId: string) => `/api/meetings/${encodeURIComponent(meetingId)}/audio`;

  /** Returns the updated meeting, or null when it failed (see `phase`). */
  async function transcribe(meetingId: string, uploadId: string): Promise<MeetingView | null> {
    setPhase({ kind: "transcribing" });
    try {
      const response = await fetch(`${base(meetingId)}/${uploadId}`, { method: "POST" });
      if (!response.ok) {
        setPhase({ kind: "failed", error: await errorOf(response), meetingId, uploadId });
        return null;
      }
      const { meeting } = (await response.json()) as { meeting: MeetingView };
      setPhase({ kind: "idle" });
      return meeting;
    } catch {
      setPhase({ kind: "failed", error: t("errors.audio.incomplete"), meetingId, uploadId });
      return null;
    }
  }

  async function upload(
    meetingId: string,
    file: File,
    language: AudioLanguage,
  ): Promise<MeetingView | null> {
    const fail = (error: string) => {
      setPhase({ kind: "failed", error, meetingId, uploadId: null });
      return null;
    };
    try {
      setPhase({ kind: "uploading", percent: 0 });
      const begin = await fetch(base(meetingId), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type,
          byteSize: file.size,
          language,
        }),
      });
      if (!begin.ok) return fail(await errorOf(begin));
      const { uploadId, chunkBytes, chunkCount } = (await begin.json()) as {
        uploadId: string;
        chunkBytes: number;
        chunkCount: number;
      };

      for (let index = 0; index < chunkCount; index++) {
        const chunk = file.slice(index * chunkBytes, (index + 1) * chunkBytes);
        let response: Response | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            response = await fetch(`${base(meetingId)}/${uploadId}?index=${index}`, {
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
          return fail(response ? await errorOf(response) : t("errors.audio.incomplete"));
        }
        setPhase({ kind: "uploading", percent: Math.round(((index + 1) / chunkCount) * 100) });
      }

      return await transcribe(meetingId, uploadId);
    } catch {
      return fail(t("errors.audio.incomplete"));
    }
  }

  /** Re-runs transcription on audio that is already uploaded. */
  async function retry(): Promise<MeetingView | null> {
    if (phase.kind !== "failed" || !phase.meetingId || !phase.uploadId) return null;
    return transcribe(phase.meetingId, phase.uploadId);
  }

  return {
    phase,
    busy,
    canRetry: phase.kind === "failed" && Boolean(phase.uploadId),
    upload,
    retry,
    reset: () => setPhase({ kind: "idle" }),
  };
}

/** Validates a picked file; toasts and returns false when it cannot be used. */
export function useAudioFilePicker() {
  const t = useT();
  return (file: File): boolean => {
    if (!isAcceptedAudio(file)) {
      toast.error(t("audio.failed"), { description: t("errors.audio.wrongType") });
      return false;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      toast.error(t("audio.failed"), {
        description: t("errors.audio.tooLarge", {
          size: formatBytes(file.size),
          limit: formatBytes(MAX_AUDIO_BYTES),
        }),
      });
      return false;
    }
    return true;
  };
}

/** File picker + language select + progress, shared by both dialogs. */
export function AudioUploadFields({
  file,
  onFile,
  language,
  onLanguage,
  phase,
  disabled,
}: {
  file: File | null;
  onFile: (file: File) => void;
  language: AudioLanguage;
  onLanguage: (language: AudioLanguage) => void;
  phase: UploadPhase;
  disabled: boolean;
}) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const validate = useAudioFilePicker();

  return (
    <>
      <Field
        label={t("audio.file")}
        hint={t("audio.formats", { limit: formatBytes(MAX_AUDIO_BYTES) })}
      >
        <input
          ref={inputRef}
          type="file"
          accept={AUDIO_ACCEPT}
          className="sr-only"
          onChange={(event) => {
            const next = event.target.files?.[0];
            if (next && validate(next)) onFile(next);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={disabled}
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
          onValueChange={(value) => onLanguage(value as AudioLanguage)}
          disabled={disabled}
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
          <Progress
            value={phase.percent}
            aria-label={t("audio.uploading", { percent: phase.percent })}
          />
          <p className="text-2xs text-text-muted">
            {t("audio.uploading", { percent: phase.percent })}
          </p>
        </div>
      )}
      {phase.kind === "transcribing" && (
        <p className="text-2xs text-text-muted">{t("audio.transcribing")}</p>
      )}
      {phase.kind === "failed" && <p className="text-2xs leading-4 text-danger">{phase.error}</p>}
    </>
  );
}
