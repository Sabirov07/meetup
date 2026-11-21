import "server-only";

import { db } from "@/backend/db";
import { logActivity } from "@/backend/actions/shared";
import { getMeeting } from "@/backend/data/meetings";
import type { SessionContext, MeetingView } from "@/shared/domain/types";
import {
  AUDIO_CHUNK_BYTES,
  MAX_AUDIO_BYTES,
  chunkCountFor,
  isAcceptedAudio,
  type AudioLanguage,
} from "@/shared/domain/audio";
import { transcribeAudio } from "./elevenlabs";

/** Uploads nobody finished are swept after this long. */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export class AudioUploadError extends Error {
  constructor(
    readonly key:
      | "wrongType"
      | "tooLarge"
      | "empty"
      | "uploadGone"
      | "badChunk"
      | "incomplete"
      | "noSpeech",
    readonly status: number,
  ) {
    super(key);
    this.name = "AudioUploadError";
  }
}

async function meetingInWorkspace(meetingId: string, workspaceId: string) {
  return db.meeting.findFirst({
    where: { id: meetingId, workspaceId },
    select: { id: true, title: true, status: true },
  });
}

export async function beginAudioUpload(
  session: SessionContext,
  meetingId: string,
  input: { filename: string; mimeType: string; byteSize: number; language: AudioLanguage },
): Promise<{ uploadId: string; chunkBytes: number; chunkCount: number } | null> {
  const meeting = await meetingInWorkspace(meetingId, session.workspace.id);
  if (!meeting) return null;

  const filename = input.filename.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200) || "recording";
  if (!isAcceptedAudio({ name: filename, type: input.mimeType })) {
    throw new AudioUploadError("wrongType", 415);
  }
  if (!Number.isInteger(input.byteSize) || input.byteSize <= 0) {
    throw new AudioUploadError("empty", 400);
  }
  if (input.byteSize > MAX_AUDIO_BYTES) throw new AudioUploadError("tooLarge", 413);

  // Housekeeping: a meeting keeps at most one pending upload, and anything
  // abandoned for a day is removed. Chunks go with their upload (cascade).
  await db.meetingAudioUpload.deleteMany({
    where: {
      OR: [
        { meetingId, workspaceId: session.workspace.id },
        { createdAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } },
      ],
    },
  });

  const chunkCount = chunkCountFor(input.byteSize);
  const upload = await db.meetingAudioUpload.create({
    data: {
      workspaceId: session.workspace.id,
      meetingId,
      uploadedByMemberId: session.member.id,
      filename,
      mimeType: input.mimeType.slice(0, 100) || "application/octet-stream",
      byteSize: input.byteSize,
      chunkCount,
      languageCode: input.language === "auto" ? null : input.language,
    },
    select: { id: true },
  });

  return { uploadId: upload.id, chunkBytes: AUDIO_CHUNK_BYTES, chunkCount };
}

async function findUpload(session: SessionContext, meetingId: string, uploadId: string) {
  const upload = await db.meetingAudioUpload.findFirst({
    where: { id: uploadId, meetingId, workspaceId: session.workspace.id },
    select: {
      id: true,
      filename: true,
      mimeType: true,
      byteSize: true,
      chunkCount: true,
      languageCode: true,
      createdAt: true,
    },
  });
  if (!upload || upload.createdAt.getTime() < Date.now() - STALE_AFTER_MS) {
    throw new AudioUploadError("uploadGone", 404);
  }
  return upload;
}

export async function storeAudioChunk(
  session: SessionContext,
  meetingId: string,
  uploadId: string,
  index: number,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
  const upload = await findUpload(session, meetingId, uploadId);
  if (!Number.isInteger(index) || index < 0 || index >= upload.chunkCount) {
    throw new AudioUploadError("badChunk", 400);
  }
  // Every chunk but the last is exactly full; the last carries the remainder.
  const expected =
    index < upload.chunkCount - 1
      ? AUDIO_CHUNK_BYTES
      : upload.byteSize - AUDIO_CHUNK_BYTES * (upload.chunkCount - 1);
  if (bytes.byteLength !== expected) throw new AudioUploadError("badChunk", 400);

  const data = bytes;
  await db.meetingAudioChunk.upsert({
    where: { uploadId_index: { uploadId, index } },
    update: { data },
    create: { uploadId, index, data },
  });
}

export async function cancelAudioUpload(
  session: SessionContext,
  meetingId: string,
  uploadId: string,
): Promise<void> {
  await db.meetingAudioUpload.deleteMany({
    where: { id: uploadId, meetingId, workspaceId: session.workspace.id },
  });
}

/**
 * Reassembles the recording, transcribes it, stores the transcript (READY, for
 * the existing analysis step), and deletes the audio. On failure the upload is
 * kept so the person can retry without uploading again.
 */
export async function transcribeAudioUpload(
  session: SessionContext,
  meetingId: string,
  uploadId: string,
  signal: AbortSignal,
): Promise<MeetingView> {
  const upload = await findUpload(session, meetingId, uploadId);
  const meeting = await meetingInWorkspace(meetingId, session.workspace.id);
  if (!meeting) throw new AudioUploadError("uploadGone", 404);

  const chunks = await db.meetingAudioChunk.findMany({
    where: { uploadId },
    orderBy: { index: "asc" },
    select: { index: true, data: true },
  });
  if (
    chunks.length !== upload.chunkCount ||
    chunks.some((chunk, i) => chunk.index !== i)
  ) {
    throw new AudioUploadError("incomplete", 409);
  }
  const audio = new Blob(
    chunks.map((chunk) => new Uint8Array(chunk.data)),
    { type: upload.mimeType },
  );
  if (audio.size !== upload.byteSize) throw new AudioUploadError("incomplete", 409);

  await db.transcript.upsert({
    where: { meetingId },
    update: { status: "FETCHING", failureReason: null },
    create: { meetingId, status: "FETCHING", source: "MANUAL" },
  });

  let result: Awaited<ReturnType<typeof transcribeAudio>>;
  try {
    result = await transcribeAudio({
      audio,
      filename: upload.filename,
      languageCode: upload.languageCode,
      signal,
    });
  } catch (error) {
    await db.transcript.update({
      where: { meetingId },
      data: {
        status: "FAILED",
        failureReason: error instanceof Error ? error.message.slice(0, 300) : "Transcription failed.",
      },
    });
    throw error;
  }

  if (result.content.trim().length === 0) {
    await db.transcript.update({
      where: { meetingId },
      data: { status: "FAILED", failureReason: "No speech was recognised." },
    });
    throw new AudioUploadError("noSpeech", 422);
  }

  // Recorded as MANUAL: the person supplied this recording themselves.
  const data = {
    content: result.content,
    entries: result.turns as never,
    status: "READY" as const,
    source: "MANUAL" as const,
    googleTranscriptName: null,
    fetchedAt: new Date(),
    failureReason: null,
  };
  await db.transcript.upsert({
    where: { meetingId },
    update: data,
    create: { meetingId, ...data },
  });
  await db.meeting.update({
    where: { id: meetingId },
    data: {
      status: "PROCESSING",
      endedAt: meeting.status === "COMPLETED" ? undefined : new Date(),
    },
  });

  // The recording is not kept once it has served its purpose.
  await db.meetingAudioUpload.deleteMany({ where: { id: uploadId } });

  await logActivity({
    workspaceId: session.workspace.id,
    actorMemberId: session.member.id,
    type: "TRANSCRIPT_READY",
    summary: `transcribed a recording of “${meeting.title}”`,
    meetingId,
    metadata: {
      source: "AUDIO_UPLOAD",
      model: result.model,
      language: result.languageCode,
      speakers: result.speakerCount,
    },
  });

  const view = await getMeeting(meetingId, session.workspace.id);
  if (!view) throw new AudioUploadError("uploadGone", 404);
  return view;
}
