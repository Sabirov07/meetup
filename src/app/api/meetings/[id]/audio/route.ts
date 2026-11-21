import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/backend/auth/guards";
import { message } from "@/backend/i18n/message";
import { isSpeechConfigured } from "@/backend/speech/elevenlabs";
import { AudioUploadError, beginAudioUpload } from "@/backend/speech/uploads";
import { formatBytes } from "@/shared/doc/attachments";
import { AUDIO_LANGUAGES, MAX_AUDIO_BYTES } from "@/shared/domain/audio";
import type { TranslationKey } from "@/shared/i18n";

const input = z.object({
  filename: z.string().max(300),
  mimeType: z.string().max(200),
  byteSize: z.number().int(),
  language: z.enum(AUDIO_LANGUAGES),
});

/**
 * Starts a call-recording upload for a meeting. The browser then sends the
 * file in chunks (each request stays under the platform's body limit) and
 * asks for transcription once every chunk is in.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: await message("errors.sessionExpired") }, { status: 401 });
  }
  if (!isSpeechConfigured()) {
    return NextResponse.json({ error: await message("errors.audio.notConfigured") }, { status: 503 });
  }

  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: await message("errors.audio.wrongType") }, { status: 400 });
  }

  try {
    const started = await beginAudioUpload(session, id, parsed.data);
    if (!started) {
      return NextResponse.json({ error: await message("errors.meeting.goneShort") }, { status: 404 });
    }
    return NextResponse.json(started);
  } catch (error) {
    if (error instanceof AudioUploadError) {
      return NextResponse.json(
        {
          error: await message(`errors.audio.${error.key}` as TranslationKey, {
            size: formatBytes(parsed.data.byteSize),
            limit: formatBytes(MAX_AUDIO_BYTES),
          }),
        },
        { status: error.status },
      );
    }
    throw error;
  }
}
