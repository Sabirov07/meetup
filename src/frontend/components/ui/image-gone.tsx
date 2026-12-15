"use client";

import { ImageOff } from "lucide-react";
import { useCallback, useState } from "react";
import { useT } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";

/**
 * Whether the image at `src` can no longer be fetched.
 *
 * An attachment is stored with the task or page it was added to, but what a
 * document holds is only its address, and an address outlives the file: the
 * text can be copied somewhere else, and the place it came from deleted. The
 * browser then draws its broken-image glyph beside the alt text, which reads
 * as a rendering fault. Whoever shows the image uses this to say what happened
 * instead.
 *
 * `onError` alone is not enough. An image in server-rendered markup can fail
 * before React has attached its handlers, and that event is never replayed —
 * so an image that is already finished and empty when it mounts is asked for
 * once more, off screen, and believed only if that fails too.
 */
export function useImageGone(src: string) {
  const [goneSrc, setGoneSrc] = useState<string | null>(null);

  const ref = useCallback(
    (node: HTMLImageElement | null) => {
      if (!node?.complete || node.naturalWidth > 0) return;
      const probe = new Image();
      probe.onerror = () => setGoneSrc(src);
      probe.src = src;
    },
    [src],
  );

  return {
    gone: goneSrc === src,
    imageProps: { ref, onError: () => setGoneSrc(src) },
  };
}

/**
 * Stands where an image would be. Not a button: there is nothing to open, and
 * nothing to download.
 */
export function ImageGone({
  alt,
  detail = false,
  className,
}: {
  alt?: string;
  /** Adds the line saying why, where there is room for one. */
  detail?: boolean;
  className?: string;
}) {
  const t = useT();
  const label = alt ? t("doc.imageGone.named", { name: alt }) : t("doc.imageGone");

  return (
    <span
      role="img"
      aria-label={label}
      title={detail ? undefined : t("doc.imageGone.hint")}
      className={cn(
        "inline-flex max-w-full items-start gap-2 rounded-md border border-dashed border-line bg-raised px-2.5 py-1.5 text-left align-middle text-2xs leading-4 text-text-faint",
        className,
      )}
    >
      <ImageOff className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate text-text-muted">{label}</span>
        {detail && <span className="mt-0.5 block">{t("doc.imageGone.hint")}</span>}
      </span>
    </span>
  );
}
