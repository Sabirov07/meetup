import "server-only";

import {
  composeTranscript,
  findAvailableTranscripts,
  listParticipants,
  listTranscriptEntries,
} from "./meet";

export type FetchedMeetTranscript = {
  conferenceRecordName: string;
  transcriptName: string;
  content: string;
  turns: { speaker: string; text: string; startedAt: string | null }[];
};

/**
 * Reads the newest finished transcript for a space this app created, as the
 * Meetup user who created it, and turns it into the text the existing AI
 * pipeline (`analyseMeeting` → `analyseTranscript`) consumes.
 *
 * Returns null when Google has no transcript — the usual case unless someone
 * switched transcription on during the call, on a Workspace edition that
 * includes it. Nothing here starts or assumes transcription.
 */
export async function fetchLatestMeetTranscript(
  userId: string,
  spaceName: string,
): Promise<FetchedMeetTranscript | null> {
  const [latest] = await findAvailableTranscripts(userId, spaceName);
  if (!latest) return null;

  const [entries, participants] = await Promise.all([
    listTranscriptEntries(userId, latest.transcript.name),
    listParticipants(userId, latest.conference.name),
  ]);
  if (entries.length === 0) return null;

  const { content, turns } = composeTranscript(entries, participants);
  return {
    conferenceRecordName: latest.conference.name,
    transcriptName: latest.transcript.name,
    content,
    turns,
  };
}
