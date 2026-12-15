-- Being mentioned in a discussion, or answered in one, now reaches the person
-- it was said to. Purely additive: one new enum and one new table, nothing
-- existing is altered, so the previous deployment keeps working against this
-- schema.
--
-- One row per person per message. It hangs off the message, so deleting the
-- message removes the notification with it.

CREATE TYPE "NotificationKind" AS ENUM ('MENTION', 'REPLY');

CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "recipientMemberId" TEXT NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "taskId" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "notifications_recipientMemberId_readAt_createdAt_idx" ON "notifications"("recipientMemberId", "readAt", "createdAt");
CREATE INDEX "notifications_taskId_idx" ON "notifications"("taskId");
CREATE INDEX "notifications_commentId_idx" ON "notifications"("commentId");
CREATE UNIQUE INDEX "notifications_recipientMemberId_commentId_key" ON "notifications"("recipientMemberId", "commentId");

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipientMemberId_fkey" FOREIGN KEY ("recipientMemberId") REFERENCES "workspace_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "task_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same lock-down as every other table: Supabase exposes PostgREST publicly,
-- and the app itself connects as the owner role, which bypasses RLS.
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
