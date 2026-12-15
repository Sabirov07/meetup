import "server-only";

import { db } from "@/backend/db";
import { UPLOAD_ENDPOINT } from "@/shared/doc/attachments";

/**
 * The images in a discussion, read for the assistant.
 *
 * Someone who pastes a screenshot and asks `@ai` what is wrong with it expects
 * the screenshot to have been looked at. So the images attached to the
 * question, and to the messages leading up to it, go to the model alongside
 * the words.
 *
 * Not all of them can. The model reads four formats, each image has a ceiling,
 * and a long thread can hold far more pictures than are worth the tokens. What
 * comes back is the subset that will be shown; the prompt says of every other
 * image that it exists and was not shown, so the model never has to guess
 * whether a message it is reading had something attached.
 */

/** The formats the model reads. AVIF, which the app also stores, is not one. */
export type ReadableImageType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

export type ShownImage = {
  mediaType: ReadableImageType;
  /** Base64, without a `data:` prefix. */
  data: string;
};

/**
 * Enough for a question with its screenshots and the few that set it up. Each
 * one costs up to a few thousand input tokens, on every answer.
 */
export const MAX_SHOWN_IMAGES = 8;

/** The API's per-image limit is 10 MB once base64-encoded, which is this many bytes. */
const MAX_IMAGE_BYTES = Math.floor((10 * 1024 * 1024 * 3) / 4);

/** The API's limit on either side of an image, in pixels. */
const MAX_IMAGE_SIDE = 8000;

/**
 * Loads the images behind these attachment URLs, most wanted first.
 *
 * `urls` is in order of priority and the result keeps to the first
 * `MAX_SHOWN_IMAGES` of them that can be shown. Anything that cannot — another
 * workspace's attachment, a deleted one, a file that is not really an image —
 * is simply absent from the map, and does not take a place.
 */
export async function loadShownImages(
  workspaceId: string,
  urls: string[],
): Promise<Map<string, ShownImage>> {
  const shown = new Map<string, ShownImage>();

  const wanted: { url: string; id: string }[] = [];
  for (const url of urls) {
    const id = attachmentIdOf(url);
    if (id && !wanted.some((item) => item.id === id)) wanted.push({ url, id });
  }
  if (wanted.length === 0) return shown;

  // Sizes first, bytes second: a thread can name dozens of images, and only a
  // handful of them are ever read into memory.
  const candidates = await db.attachment.findMany({
    where: {
      id: { in: wanted.map((item) => item.id) },
      // The same wall the attachment route puts up: a reference to another
      // workspace's file resolves to nothing.
      workspaceId,
      mimeType: { startsWith: "image/" },
      byteSize: { lte: MAX_IMAGE_BYTES },
    },
    select: { id: true, width: true, height: true },
  });
  const fits = new Set(
    candidates
      .filter(
        (row) => (row.width ?? 0) <= MAX_IMAGE_SIDE && (row.height ?? 0) <= MAX_IMAGE_SIDE,
      )
      .map((row) => row.id),
  );

  const chosen = wanted.filter((item) => fits.has(item.id)).slice(0, MAX_SHOWN_IMAGES);
  if (chosen.length === 0) return shown;

  const rows = await db.attachment.findMany({
    where: { id: { in: chosen.map((item) => item.id) }, workspaceId },
    select: { id: true, data: true },
  });
  const bytesById = new Map(rows.map((row) => [row.id, row.data]));

  for (const item of chosen) {
    const bytes = bytesById.get(item.id);
    if (!bytes) continue;
    // The stored type is the one the browser claimed at upload. The model
    // rejects a request whose image does not match its label, and one
    // mislabelled file should not cost the whole answer — so the bytes decide.
    const mediaType = sniffImageType(bytes);
    if (!mediaType) continue;
    shown.set(item.url, { mediaType, data: Buffer.from(bytes).toString("base64") });
  }
  return shown;
}

function attachmentIdOf(url: string): string | null {
  const prefix = `${UPLOAD_ENDPOINT}/`;
  if (!url.startsWith(prefix)) return null;
  const id = url.slice(prefix.length);
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/** Which readable format these bytes are, by their signature, or null. */
function sniffImageType(bytes: Uint8Array): ReadableImageType | null {
  const starts = (signature: number[], at = 0) =>
    bytes.length >= at + signature.length &&
    signature.every((byte, index) => bytes[at + index] === byte);

  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  // "GIF8"
  if (starts([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  // "RIFF" …size… "WEBP"
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}
