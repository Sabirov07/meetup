"use client";

import { Loader2, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  MAX_IMAGE_BYTES,
  UPLOAD_ENDPOINT,
  formatBytes,
  isAcceptedImage,
  type UploadedAttachment,
} from "@/shared/doc/attachments";
import { MAX_COMMENT_IMAGES, type CommentImage } from "@/shared/domain/comment-images";
import { useT } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
import { ImageGone, useImageGone } from "@/frontend/components/ui/image-gone";
import { ImageLightbox } from "@/frontend/components/ui/image-lightbox";

/**
 * The images on a message being written.
 *
 * An image is uploaded the moment it is pasted, not when the message is sent:
 * the thumbnail under the box is then the stored image itself, and sending is
 * the same quick round-trip it is for words. It lands as an attachment on the
 * task, exactly as one pasted into the task's document does.
 *
 * Held by whoever owns the draft rather than by the composer, because the
 * owner is who decides when a message may be sent (not while an upload is in
 * flight) and when the draft is over.
 */
export function useCommentImages(taskId: string, initial: CommentImage[] = []) {
  const t = useT();
  const [images, setImages] = useState<CommentImage[]>(initial);
  const [pending, setPending] = useState(0);
  /**
   * Images attached plus uploads in flight. A ref because several files are
   * taken one after another in a single call, and each has to see the ones
   * before it without waiting for a render.
   */
  const claimed = useRef(initial.length);

  /** One at a time and in the order given, so the strip keeps that order. */
  async function add(files: File[]) {
    for (const file of files) {
      const name = file.name || t("errors.upload.thatFile");

      if (!isAcceptedImage(file.type)) {
        toast.error(t("discussion.image.rejected"), {
          description: t("discussion.image.wrongType", { name }),
        });
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error(t("discussion.image.rejected"), {
          description: t("errors.upload.tooLarge", {
            name,
            size: formatBytes(file.size),
            limit: formatBytes(MAX_IMAGE_BYTES),
          }),
        });
        continue;
      }
      if (claimed.current >= MAX_COMMENT_IMAGES) {
        toast.error(t("discussion.image.full", { max: MAX_COMMENT_IMAGES }));
        break;
      }

      claimed.current += 1;
      setPending((count) => count + 1);
      try {
        const form = new FormData();
        form.set("taskId", taskId);
        form.set("file", file);

        const response = await fetch(UPLOAD_ENDPOINT, { method: "POST", body: form });
        const payload = (await response.json().catch(() => null)) as
          | (UploadedAttachment & { error?: string })
          | null;
        if (!response.ok || !payload?.url) {
          throw new Error(payload?.error ?? t("doc.upload.incomplete"));
        }

        setImages((current) => [...current, { url: payload.url, alt: payload.filename }]);
      } catch (error) {
        claimed.current -= 1;
        toast.error(t("discussion.image.failed"), {
          description: error instanceof Error ? error.message : undefined,
        });
      } finally {
        setPending((count) => count - 1);
      }
    }
  }

  function remove(url: string) {
    claimed.current -= 1;
    setImages((current) => current.filter((image) => image.url !== url));
  }

  /** The message was sent; the next one starts with nothing attached. */
  function reset() {
    claimed.current = 0;
    setImages([]);
  }

  return { images, pending, uploading: pending > 0, add, remove, reset };
}

export type CommentImageDraft = ReturnType<typeof useCommentImages>;

/** The strip under the composer: what is attached, and what is still on its way. */
export function DraftImages({ draft }: { draft: CommentImageDraft }) {
  const t = useT();
  if (draft.images.length === 0 && draft.pending === 0) return null;

  return (
    <ul className="mt-1.5 flex flex-wrap gap-1.5">
      {draft.images.map((image) => (
        <li
          key={image.url}
          className="relative h-14 w-20 overflow-hidden rounded-md border border-line bg-canvas"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- the bytes
              come from an authenticated route, which the image optimiser
              cannot fetch on the user's behalf. */}
          <img src={image.url} alt={image.alt} className="h-full w-full object-cover" />
          <button
            type="button"
            aria-label={t("discussion.image.remove")}
            title={t("discussion.image.remove")}
            onClick={() => draft.remove(image.url)}
            className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/65 text-white transition-colors hover:bg-black/85"
          >
            <X className="h-3 w-3" />
          </button>
        </li>
      ))}

      {Array.from({ length: draft.pending }, (_, index) => (
        <li
          key={`pending-${index}`}
          role="status"
          aria-label={t("discussion.image.uploading")}
          className="flex h-14 w-20 items-center justify-center rounded-md border border-line bg-raised"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-text-faint" />
        </li>
      ))}
    </ul>
  );
}

/** The images on a posted message. Each opens full size. */
export function CommentImages({ images }: { images: CommentImage[] }) {
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null);
  if (images.length === 0) return null;

  // One image is shown at its own shape, since it is usually the point of the
  // message; several become a row of even tiles to pick from.
  const single = images.length === 1;

  return (
    <>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {images.map((image) => (
          <PostedImage
            key={image.url}
            image={image}
            single={single}
            onOpen={() => setZoomed({ src: image.url, alt: image.alt })}
          />
        ))}
      </div>

      <ImageLightbox image={zoomed} onClose={() => setZoomed(null)} />
    </>
  );
}

/** One thumbnail on a posted message, or a note that its file is gone. */
function PostedImage({
  image,
  single,
  onOpen,
}: {
  image: CommentImage;
  single: boolean;
  onOpen: () => void;
}) {
  const t = useT();
  const { gone, imageProps } = useImageGone(image.url);

  if (gone) return <ImageGone alt={image.alt} detail={single} />;

  return (
    <button
      type="button"
      aria-label={t("discussion.image.open", { name: image.alt || t("doc.image") })}
      onClick={onOpen}
      className="block max-w-full overflow-hidden rounded-md border border-line bg-canvas transition-colors hover:border-accent"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- see DraftImages. */}
      <img
        {...imageProps}
        src={image.url}
        alt={image.alt}
        loading="lazy"
        className={cn(
          single ? "max-h-56 max-w-full object-contain" : "h-24 w-36 object-cover object-top",
        )}
      />
    </button>
  );
}
