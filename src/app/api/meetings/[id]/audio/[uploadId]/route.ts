import { NextResponse } from "next/server";
import { getSessionContext } from "@/backend/auth/guards";
import { message } from "@/backend/i18n/message";
import { SpeechApiError, SpeechNotConfiguredError } from "@/backend/speech/elevenlabs";
import {
  AudioUploadError,
  cancelAudioUpload,
  storeAudioChunk,
  transcribeAudioUpload,
} from "@/backend/speech/uploads";
import { AUDIO_CHUNK_BYTES } from "@/shared/domain/audio";
import type { TranslationKey } from "@/shared/i18n";

/**
 * Transcribing an hour of audio takes well under a minute in practice; this
 * leaves headroom. 300 s is the ceiling on Vercel's Hobby plan.
 */
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; uploadId: string }> };

async function failure(error: unknown) {
  if (error instanceof AudioUploadError) {
    return NextResponse.json(
      { error: await message(`errors.audio.${error.key}` as TranslationKey) },
      { status: error.status },
    );
  }
  if (error instanceof SpeechNotConfiguredError) {
    return NextResponse.json({ error: await message("errors.audio.notConfigured") }, { status: 503 });
  }
  if (error instanceof SpeechApiError) {
    return NextResponse.json(
      { error: await message("errors.audio.failedWith", { reason: error.message }) },
      { status: 502 },
    );
  }
  throw error;
}

async function unauthorised() {
  return NextResponse.json({ error: await message("errors.sessionExpired") }, { status: 401 });
}

/** One chunk: raw bytes, `?index=N`. */
export async function PUT(request: Request, { params }: Params) {
  const { id, uploadId } = await params;
  const session = await getSessionContext();
  if (!session) return unauthorised();

  const index = Number(new URL(request.url).searchParams.get("index"));
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > AUDIO_CHUNK_BYTES) return failure(new AudioUploadError("badChunk", 413));

  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    await storeAudioChunk(session, id, uploadId, index, bytes);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return failure(error);
  }
}

/** Every chunk is in: transcribe, store the transcript, drop the audio. */
export async function POST(request: Request, { params }: Params) {
  const { id, uploadId } = await params;
  const session = await getSessionContext();
  if (!session) return unauthorised();

  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(285_000)]);
    const meeting = await transcribeAudioUpload(session, id, uploadId, signal);
    return NextResponse.json({ meeting });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  const { id, uploadId } = await params;
  const session = await getSessionContext();
  if (!session) return unauthorised();
  await cancelAudioUpload(session, id, uploadId);
  return new NextResponse(null, { status: 204 });
}
