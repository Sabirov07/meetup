-- Call recordings on their way to speech-to-text. Purely additive: two new
-- tables, nothing existing is altered, so the previous deployment keeps
-- working against this schema.
--
-- Rows are transient: deleted once the transcript is stored, and swept after
-- a day otherwise.

CREATE TABLE "meeting_audio_uploads" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "uploadedByMemberId" TEXT,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "chunkCount" INTEGER NOT NULL,
    "languageCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meeting_audio_uploads_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "meeting_audio_chunks" (
    "id" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "meeting_audio_chunks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "meeting_audio_uploads_meetingId_idx" ON "meeting_audio_uploads"("meetingId");
CREATE INDEX "meeting_audio_uploads_createdAt_idx" ON "meeting_audio_uploads"("createdAt");
CREATE UNIQUE INDEX "meeting_audio_chunks_uploadId_index_key" ON "meeting_audio_chunks"("uploadId", "index");

ALTER TABLE "meeting_audio_uploads" ADD CONSTRAINT "meeting_audio_uploads_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "meeting_audio_uploads" ADD CONSTRAINT "meeting_audio_uploads_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "meeting_audio_chunks" ADD CONSTRAINT "meeting_audio_chunks_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "meeting_audio_uploads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same lock-down as every other table: Supabase exposes PostgREST publicly,
-- and the app itself connects as the owner role, which bypasses RLS.
ALTER TABLE "meeting_audio_uploads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "meeting_audio_chunks" ENABLE ROW LEVEL SECURITY;
