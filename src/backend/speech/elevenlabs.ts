import "server-only";

/**
 * Speech-to-text for uploaded call recordings — ElevenLabs Scribe.
 *
 * Chosen for: Russian support, speaker diarization included in the base
 * price, a single synchronous request, and the lowest list price of the
 * providers compared (about $0.20 per hour of audio for Scribe v3).
 *
 *   POST https://api.elevenlabs.io/v1/speech-to-text   (multipart/form-data)
 *     file, model_id, language_code?, diarize=true, timestamps_granularity=word
 *
 * The API key is read server-side only and is never logged, returned, or
 * included in an error message.
 */

const DEFAULT_MODEL = "scribe_v3";
const DEFAULT_BASE = "https://api.elevenlabs.io";

export class SpeechNotConfiguredError extends Error {
  constructor() {
    super("Audio transcription is not configured. Set ELEVENLABS_API_KEY on the server.");
    this.name = "SpeechNotConfiguredError";
  }
}

export class SpeechApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SpeechApiError";
  }
}

/**
 * The key as pasted into the host's dashboard, minus the usual copy-paste
 * debris: surrounding whitespace, quotes, or a stray "KEY=" prefix.
 */
function readApiKey(): string | null {
  let value = process.env.ELEVENLABS_API_KEY?.trim() ?? "";
  value = value.replace(/^ELEVENLABS_API_KEY\s*=\s*/, "").trim();
  value = value.replace(/^["'`]+|["'`]+$/g, "").trim();
  return value || null;
}

export function isSpeechConfigured(): boolean {
  return readApiKey() !== null;
}

export function speechIntegrationStatus(): { configured: boolean; missing: string[] } {
  const missing = isSpeechConfigured() ? [] : ["ELEVENLABS_API_KEY"];
  return { configured: missing.length === 0, missing };
}

type ScribeWord = {
  text: string;
  start?: number;
  end?: number;
  type?: "word" | "spacing" | "audio_event";
  speaker_id?: string | null;
};

type ScribeResponse = {
  language_code?: string;
  text?: string;
  words?: ScribeWord[];
};

export type TranscriptTurn = {
  speaker: string;
  text: string;
  /** Not a wall-clock time for uploaded audio — see `offsetSeconds`. */
  startedAt: null;
  offsetSeconds: number | null;
};

export type SpeechTranscript = {
  content: string;
  turns: TranscriptTurn[];
  languageCode: string | null;
  speakerCount: number;
  model: string;
};

/**
 * Groups word-level output into speaker turns. Speakers are numbered in the
 * order they first speak; the analysis step maps them to people from context.
 */
export function composeTurns(words: ScribeWord[], languageCode: string | null): TranscriptTurn[] {
  const label = languageCode?.startsWith("ru") ? "Спикер" : "Speaker";
  const numbers = new Map<string, number>();
  const turns: (TranscriptTurn & { key: string })[] = [];

  for (const word of words) {
    if (word.type === "audio_event") continue;
    const key = word.speaker_id ?? "unknown";
    let current = turns[turns.length - 1];
    if (!current || current.key !== key) {
      if (word.type === "spacing") continue; // never open a turn with whitespace
      if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
      current = {
        key,
        speaker: `${label} ${numbers.get(key)}`,
        text: "",
        startedAt: null,
        offsetSeconds: typeof word.start === "number" ? word.start : null,
      };
      turns.push(current);
    }
    current.text += word.text;
  }

  return turns
    .map((turn) => ({
      speaker: turn.speaker,
      text: turn.text.replace(/\s+/g, " ").trim(),
      startedAt: turn.startedAt,
      offsetSeconds: turn.offsetSeconds,
    }))
    .filter((turn) => turn.text.length > 0);
}

function timestamp(seconds: number | null): string {
  if (seconds === null) return "";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `[${h}:${mm}:${ss}] ` : `[${mm}:${ss}] `;
}

export async function transcribeAudio(input: {
  audio: Blob;
  filename: string;
  /** ISO 639-1, or null to let the model detect the language. */
  languageCode: string | null;
  signal?: AbortSignal;
}): Promise<SpeechTranscript> {
  const apiKey = readApiKey();
  if (!apiKey) throw new SpeechNotConfiguredError();

  const model = process.env.ELEVENLABS_STT_MODEL?.trim() || DEFAULT_MODEL;
  const base = (process.env.ELEVENLABS_API_BASE?.trim() || DEFAULT_BASE).replace(/\/+$/, "");

  const form = new FormData();
  form.set("file", input.audio, input.filename);
  form.set("model_id", model);
  form.set("diarize", "true");
  form.set("timestamps_granularity", "word");
  form.set("tag_audio_events", "false");
  if (input.languageCode) form.set("language_code", input.languageCode);

  let response: Response;
  try {
    response = await fetch(`${base}/v1/speech-to-text`, {
      method: "POST",
      headers: { "xi-api-key": apiKey },
      body: form,
      cache: "no-store",
      signal: input.signal,
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new SpeechApiError("Transcription took too long. Try again, or upload a shorter recording.", 504);
    }
    throw new SpeechApiError("Could not reach the transcription service.", 502);
  }

  if (!response.ok) {
    // Keep the provider's human-readable message only, never the raw body.
    let detail = "";
    let code = "";
    try {
      const body = (await response.json()) as {
        detail?: { message?: unknown; status?: unknown } | string;
      };
      const raw = typeof body.detail === "string" ? body.detail : body.detail?.message;
      if (typeof raw === "string") detail = raw.slice(0, 240);
      if (typeof body.detail === "object" && typeof body.detail?.status === "string") {
        code = body.detail.status.slice(0, 64);
      }
    } catch {
      /* not JSON */
    }
    // ElevenLabs' own reason is what tells a wrong key apart from a key that
    // lacks the Speech to Text permission or a blocked free tier.
    const known: Record<string, string> = {
      invalid_api_key: "the API key is not valid — copy it again into ELEVENLABS_API_KEY and redeploy",
      missing_permissions: "the API key has no Speech to Text access — enable it on the key",
      detected_unusual_activity: "ElevenLabs blocked free-tier API use on this account — a paid plan removes this",
      quota_exceeded: "the ElevenLabs account is out of credits",
    };
    const reason =
      known[code] ??
      (detail ||
        (response.status === 401
          ? "the API key was rejected"
          : response.status === 402 || response.status === 429
            ? "the account is out of credits or rate-limited"
            : `HTTP ${response.status}`));
    throw new SpeechApiError(`Transcription failed: ${reason}.`, response.status);
  }

  const data = (await response.json()) as ScribeResponse;
  const languageCode = data.language_code ?? input.languageCode;
  const turns = composeTurns(data.words ?? [], languageCode);

  const content =
    turns.length > 0
      ? turns.map((t) => `${timestamp(t.offsetSeconds)}${t.speaker}: ${t.text}`).join("\n")
      : (data.text ?? "").trim();

  return {
    content,
    turns,
    languageCode: languageCode ?? null,
    speakerCount: new Set(turns.map((t) => t.speaker)).size,
    model,
  };
}
