/**
 * Images attached to a message in a task discussion.
 *
 * A message stays the plain text someone typed (see `mentions.ts`), so an image
 * is carried the way a task document carries one: as a Markdown reference to an
 * attachment on the task — `![name](/api/attachments/<id>)` — after the words.
 * No second table, nothing to keep in step with the text, and the message still
 * reads sensibly anywhere this module is not: an export, the MCP tools, the
 * assistant's prompt.
 *
 * Only references to this app's own attachment route count. An arbitrary URL in
 * the same syntax stays text, so a message cannot make every reader's browser
 * fetch an image from somewhere else.
 */

import { UPLOAD_ENDPOINT } from "../doc/attachments";

/** Enough for a before-and-after and a few details; a gallery belongs in the document. */
export const MAX_COMMENT_IMAGES = 6;

/** The limit on what someone writes. The image references are not counted against it. */
export const MAX_COMMENT_TEXT = 4000;

export type CommentImage = { url: string; alt: string };

const IMAGE_REFERENCE = new RegExp(
  `!\\[([^\\]\\n]*)\\]\\((${UPLOAD_ENDPOINT}/[A-Za-z0-9_-]+)\\)`,
  "g",
);

/**
 * Separates what was written from what was attached.
 *
 * References are taken from anywhere in the message, not only its end, because
 * a message posted through the MCP tools may put one mid-sentence. A message
 * with no images comes back untouched.
 */
export function splitCommentImages(body: string): { text: string; images: CommentImage[] } {
  const images: CommentImage[] = [];
  const stripped = body.replace(IMAGE_REFERENCE, (_match, alt: string, url: string) => {
    // The same attachment named twice is still one image.
    if (!images.some((image) => image.url === url)) images.push({ url, alt });
    return "";
  });

  if (images.length === 0) return { text: body, images };

  // A line that held only an image is now empty; close the gap it leaves.
  const text = stripped
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, images };
}

/** The stored form of a message: the words, then one reference per image. */
export function joinCommentImages(text: string, images: CommentImage[]): string {
  const words = text.trim();
  const references = images
    .map((image) => `![${image.alt.replace(/[[\]\n]/g, "")}](${image.url})`)
    .join("\n");
  return words && references ? `${words}\n\n${references}` : words || references;
}
