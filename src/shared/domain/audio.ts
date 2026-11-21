/**
 * Limits for call-recording uploads, shared by the browser (to fail fast and
 * to slice the file) and the server (which enforces them).
 */

/**
 * Bytes per chunk. A serverless request body is capped at about 4.5 MB on
 * Vercel, so each chunk stays well under that.
 */
export const AUDIO_CHUNK_BYTES = 3 * 1024 * 1024;

/** ~2–3 hours of a typical phone recording; far less of a video file. */
export const MAX_AUDIO_BYTES = 150 * 1024 * 1024;

export const AUDIO_LANGUAGES = ["ru", "en", "auto"] as const;
export type AudioLanguage = (typeof AUDIO_LANGUAGES)[number];

const AUDIO_EXTENSIONS = [
  "mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "webm", "flac",
  "amr", "3gp", "3gpp", "mp4", "mov", "wma", "caf",
];

export const AUDIO_ACCEPT = ["audio/*", "video/mp4", "video/webm", "video/quicktime",
  ...AUDIO_EXTENSIONS.map((ext) => `.${ext}`)].join(",");

/** Accepts by MIME type or, since phones often send none, by extension. */
export function isAcceptedAudio(file: { name: string; type: string }): boolean {
  const type = file.type.toLowerCase();
  if (type.startsWith("audio/")) return true;
  if (type === "video/mp4" || type === "video/webm" || type === "video/quicktime") return true;
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  return AUDIO_EXTENSIONS.includes(ext);
}

export function chunkCountFor(byteSize: number): number {
  return Math.max(1, Math.ceil(byteSize / AUDIO_CHUNK_BYTES));
}
