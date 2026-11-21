import "server-only";

import { MEET_API_BASE } from "./config";
import { getAccessToken } from "./oauth";

/**
 * Google Meet REST API v2 client.
 *
 * Only the endpoints this product needs, called with plain `fetch` rather than
 * the full `googleapis` package — the surface is small enough that the extra
 * dependency would not pay for itself.
 *
 * Endpoints used (v2), all covered by the `meetings.space.created` scope for
 * spaces this app created:
 *   POST /spaces
 *   GET  /spaces/{id}
 *   GET  /conferenceRecords?filter=space.name="spaces/..."
 *   GET  /conferenceRecords/{id}
 *   GET  /conferenceRecords/{id}/participants
 *   GET  /conferenceRecords/{id}/transcripts
 *   GET  /conferenceRecords/{id}/transcripts/{id}/entries
 *
 * Calls are made as a specific Meetup user with that user's own grant.
 */

export class MeetApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** True when retrying later could plausibly succeed. */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "MeetApiError";
  }
}

async function call<T>(userId: string, path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken(userId);
  const response = await fetch(`${MEET_API_BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });

  if (!response.ok) {
    // Keep Google's human-readable message only; never echo a raw body.
    let detail = "";
    try {
      const parsed = (await response.json()) as { error?: { message?: unknown } };
      if (typeof parsed.error?.message === "string") detail = parsed.error.message.slice(0, 200);
    } catch {
      /* not JSON */
    }
    // 403 here usually means the scope was granted but the account's Workspace
    // edition does not include the feature — worth saying plainly.
    const retryable = response.status === 429 || response.status >= 500;
    throw new MeetApiError(
      `Google Meet API ${response.status}${detail ? `: ${detail}` : ""}`,
      response.status,
      retryable,
    );
  }

  return (await response.json()) as T;
}

export type MeetSpace = {
  /** Resource name, e.g. "spaces/abc123". */
  name: string;
  meetingUri: string;
  meetingCode: string;
};

/** Creates a brand-new meeting space and returns its real join URL. */
export async function createSpace(userId: string): Promise<MeetSpace> {
  const space = await call<{
    name: string;
    meetingUri?: string;
    meetingCode?: string;
  }>(userId, "/spaces", { method: "POST", body: JSON.stringify({}) });

  if (!space.meetingUri) {
    throw new MeetApiError("Google created the space but returned no join URL.", 502, true);
  }

  return {
    name: space.name,
    meetingUri: space.meetingUri,
    meetingCode: space.meetingCode ?? "",
  };
}

/** Resource names are interpolated into paths, so their shape is checked. */
function assertResourceName(name: string, pattern: RegExp): void {
  if (!pattern.test(name)) {
    throw new MeetApiError(`Unexpected Google Meet resource name.`, 400, false);
  }
}
const SPACE_NAME = /^spaces\/[A-Za-z0-9_-]+$/;
const CONFERENCE_NAME = /^conferenceRecords\/[A-Za-z0-9_-]+$/;
const TRANSCRIPT_NAME = /^conferenceRecords\/[A-Za-z0-9_-]+\/transcripts\/[A-Za-z0-9_-]+$/;

/** Reads a space this app created (join URL, code, active conference). */
export async function getSpace(
  userId: string,
  spaceName: string,
): Promise<MeetSpace & { activeConference?: { conferenceRecord?: string } }> {
  assertResourceName(spaceName, SPACE_NAME);
  const space = await call<{
    name: string;
    meetingUri?: string;
    meetingCode?: string;
    activeConference?: { conferenceRecord?: string };
  }>(userId, `/${spaceName}`);
  return {
    name: space.name,
    meetingUri: space.meetingUri ?? "",
    meetingCode: space.meetingCode ?? "",
    activeConference: space.activeConference,
  };
}

export type ConferenceRecord = {
  name: string;
  startTime: string;
  endTime?: string;
  space?: string;
};

export async function getConferenceRecord(
  userId: string,
  conferenceRecordName: string,
): Promise<ConferenceRecord> {
  assertResourceName(conferenceRecordName, CONFERENCE_NAME);
  return call<ConferenceRecord>(userId, `/${conferenceRecordName}`);
}

/** Conference records for a space, newest first. Empty until a call happens. */
export async function listConferenceRecords(
  userId: string,
  spaceName: string,
): Promise<ConferenceRecord[]> {
  assertResourceName(spaceName, SPACE_NAME);
  const records: ConferenceRecord[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ filter: `space.name="${spaceName}"` });
    if (pageToken) query.set("pageToken", pageToken);
    const data = await call<{ conferenceRecords?: ConferenceRecord[]; nextPageToken?: string }>(
      userId,
      `/conferenceRecords?${query.toString()}`,
    );
    records.push(...(data.conferenceRecords ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return records.sort((a, b) => b.startTime.localeCompare(a.startTime));
}

export type MeetTranscript = {
  name: string;
  /** STARTED | ENDED | FILE_GENERATED */
  state?: string;
  startTime?: string;
  endTime?: string;
};

export async function listTranscripts(
  userId: string,
  conferenceRecordName: string,
): Promise<MeetTranscript[]> {
  assertResourceName(conferenceRecordName, CONFERENCE_NAME);
  const data = await call<{ transcripts?: MeetTranscript[] }>(
    userId,
    `/${conferenceRecordName}/transcripts`,
  );
  return data.transcripts ?? [];
}

/**
 * Transcripts whose entries can be read, across every conference held in a
 * space, newest first. A transcript only exists if someone switched
 * transcription on during the call, on a Workspace edition that includes it;
 * an empty result is normal, not an error.
 */
export async function findAvailableTranscripts(
  userId: string,
  spaceName: string,
): Promise<{ conference: ConferenceRecord; transcript: MeetTranscript }[]> {
  const found: { conference: ConferenceRecord; transcript: MeetTranscript }[] = [];
  for (const conference of await listConferenceRecords(userId, spaceName)) {
    for (const transcript of await listTranscripts(userId, conference.name)) {
      // Entries are readable once the transcript has ended; FILE_GENERATED
      // additionally means the Docs file exists.
      if (transcript.state === "ENDED" || transcript.state === "FILE_GENERATED") {
        found.push({ conference, transcript });
      }
    }
  }
  return found;
}

export type TranscriptEntry = {
  name: string;
  participant: string;
  text: string;
  languageCode?: string;
  startTime?: string;
  endTime?: string;
};

/** Pages through every entry for a transcript. */
export async function listTranscriptEntries(
  userId: string,
  transcriptName: string,
): Promise<TranscriptEntry[]> {
  assertResourceName(transcriptName, TRANSCRIPT_NAME);
  const entries: TranscriptEntry[] = [];
  let pageToken: string | undefined;

  do {
    const query = new URLSearchParams({ pageSize: "100" });
    if (pageToken) query.set("pageToken", pageToken);
    const data = await call<{ transcriptEntries?: TranscriptEntry[]; nextPageToken?: string }>(
      userId,
      `/${transcriptName}/entries?${query.toString()}`,
    );
    entries.push(...(data.transcriptEntries ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken);

  return entries;
}

export type ParticipantInfo = { name: string; displayName: string };

/** Maps participant resource names to display names for speaker labels. */
export async function listParticipants(
  userId: string,
  conferenceRecordName: string,
): Promise<Map<string, string>> {
  type Participant = {
    name: string;
    signedinUser?: { displayName?: string };
    anonymousUser?: { displayName?: string };
    phoneUser?: { displayName?: string };
  };

  assertResourceName(conferenceRecordName, CONFERENCE_NAME);
  const participants: Participant[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ pageSize: "250" });
    if (pageToken) query.set("pageToken", pageToken);
    const data = await call<{ participants?: Participant[]; nextPageToken?: string }>(
      userId,
      `/${conferenceRecordName}/participants?${query.toString()}`,
    );
    participants.push(...(data.participants ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken);

  const map = new Map<string, string>();
  for (const p of participants) {
    const label =
      p.signedinUser?.displayName ??
      p.anonymousUser?.displayName ??
      p.phoneUser?.displayName ??
      "Unknown speaker";
    map.set(p.name, label);
  }
  return map;
}

/**
 * Turns entries into the transcript shape we store: readable text plus
 * structured turns. Speaker names come from the participants list where
 * available, and fall back to a stable anonymous label.
 */
export function composeTranscript(
  entries: TranscriptEntry[],
  participants: Map<string, string>,
): { content: string; turns: { speaker: string; text: string; startedAt: string | null }[] } {
  const anonymous = new Map<string, string>();

  const turns = entries.map((entry) => {
    let speaker = participants.get(entry.participant);
    if (!speaker) {
      if (!anonymous.has(entry.participant)) {
        anonymous.set(entry.participant, `Speaker ${anonymous.size + 1}`);
      }
      speaker = anonymous.get(entry.participant)!;
    }
    return {
      speaker,
      text: entry.text.trim(),
      startedAt: entry.startTime ?? null,
    };
  });

  return {
    content: turns.map((t) => `${t.speaker}: ${t.text}`).join("\n"),
    turns,
  };
}
