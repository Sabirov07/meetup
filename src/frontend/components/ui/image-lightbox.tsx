"use client";

import { Download } from "lucide-react";
import { useT } from "@/frontend/i18n";
import { Dialog, DialogContent, DialogTitle } from "@/frontend/components/ui/dialog";
import { ImageGone, useImageGone } from "@/frontend/components/ui/image-gone";

/**
 * An image opened full size, with a way to keep a copy.
 *
 * Shared by everything that shows an attachment small — a document's figures,
 * a discussion's thumbnails — because a screenshot squeezed into a drawer is
 * only ever a preview of itself.
 */
export function ImageLightbox({
  image,
  onClose,
}: {
  image: { src: string; alt: string } | null;
  onClose: () => void;
}) {
  const t = useT();
  const { gone, imageProps } = useImageGone(image?.src ?? "");

  return (
    <Dialog open={Boolean(image)} onOpenChange={(open) => !open && onClose()}>
      {image && (
        <DialogContent className="max-h-[92vh] max-w-[min(72rem,calc(100%-3rem))] bg-canvas p-0">
          <DialogTitle className="sr-only">{image.alt || t("doc.image")}</DialogTitle>
          {gone ? (
            // Whoever opened this saw the image a moment ago, so this is the
            // rare case of it being deleted in between. No download either:
            // the link would hand over the error page as a file.
            <div className="px-4 py-10 pr-12">
              <ImageGone alt={image.alt} detail />
            </div>
          ) : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- the bytes
                  come from an authenticated route, which the image optimiser
                  cannot fetch on the user's behalf. */}
              <img
                {...imageProps}
                src={image.src}
                alt={image.alt}
                className="max-h-[88vh] w-full object-contain"
              />
              <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2">
                <span className="truncate text-2xs text-text-muted">
                  {image.alt || t("doc.image")}
                </span>
                <a
                  href={image.src}
                  download
                  className="flex shrink-0 items-center gap-1.5 text-2xs text-accent-bright hover:underline"
                >
                  <Download className="h-3 w-3" />
                  {t("doc.download")}
                </a>
              </div>
            </>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
