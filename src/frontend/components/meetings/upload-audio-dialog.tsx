"use client";

import { Info, Upload } from "lucide-react";
import { useState } from "react";
import type { MeetingView } from "@/shared/domain/types";
import type { AudioLanguage } from "@/shared/domain/audio";
import { useT } from "@/frontend/i18n";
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
import { AudioUploadFields, useAudioUpload } from "./use-audio-upload";

/** Upload a call recording to an existing meeting and get a transcript back. */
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
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState<AudioLanguage>("ru");
  const uploader = useAudioUpload();

  function finish(updated: MeetingView | null) {
    if (!updated) return;
    onTranscribed(updated);
    onOpenChange(false);
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("audio.title")}</DialogTitle>
        <DialogDescription>{t("audio.description", { title: meeting.title })}</DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <AudioUploadFields
          file={file}
          onFile={(next) => {
            uploader.reset();
            setFile(next);
          }}
          language={language}
          onLanguage={setLanguage}
          phase={uploader.phase}
          disabled={uploader.busy}
        />
        <div className="tone-info flex items-start gap-2 rounded-md bg-[var(--tone-bg)] px-2.5 py-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tone-fg)]" />
          <p className="text-2xs leading-4 text-text-secondary">{t("audio.privacy")}</p>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={uploader.busy}>
          {t("common.cancel")}
        </Button>
        {uploader.canRetry ? (
          <Button variant="primary" onClick={() => void uploader.retry().then(finish)}>
            {t("audio.retry")}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => file && void uploader.upload(meeting.id, file, language).then(finish)}
            loading={uploader.busy}
            loadingLabel={
              uploader.phase.kind === "uploading"
                ? t("audio.uploading", { percent: uploader.phase.percent })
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
