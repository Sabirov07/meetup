-- Process tasks: a task that holds its goal, its flow, its steps with
-- screenshots and its review gates on one page.
--
-- Purely additive — new nullable columns, one defaulted flag, two new enums
-- and two new tables — so the previous deployment keeps working against this
-- schema, and no existing row changes meaning.
--
--   spaces     isProcess marks a process section; pmReviewerMemberId and
--              ceoMemberId say who holds its two review gates.
--   tasks      goal, flowchartId, the task's own PM reviewer, a who-and-when
--              for each of the three gates, and the library page saved from it.
--   subtasks   the flow box a step describes, and who performs it.
--   step_screenshots        ordered screenshots per step; the bytes stay in
--                           `attachments`, so they are served by the same
--                           workspace-checked route as every other image.
--   knowledge_doc_versions  what a process page said before it was approved
--                           again.
--
-- The five PROCESS_* status rows are not written here: a workspace gets them
-- the first time one of its sections is made a process section.

-- CreateEnum
CREATE TYPE "StepActor" AS ENUM ('CLIENT', 'SUPPLIER', 'ADMIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "ScreenshotKind" AS ENUM ('MOCK', 'REAL');

-- AlterTable
ALTER TABLE "spaces" ADD COLUMN "ceoMemberId" TEXT,
ADD COLUMN "isProcess" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "pmReviewerMemberId" TEXT;

-- AlterTable
ALTER TABLE "subtasks" ADD COLUMN "actor" "StepActor",
ADD COLUMN "flowNodeId" TEXT;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN "ceoApprovedAt" TIMESTAMP(3),
ADD COLUMN "ceoApprovedByMemberId" TEXT,
ADD COLUMN "flowApprovedAt" TIMESTAMP(3),
ADD COLUMN "flowApprovedByMemberId" TEXT,
ADD COLUMN "flowchartId" TEXT,
ADD COLUMN "goal" TEXT,
ADD COLUMN "knowledgeDocId" TEXT,
ADD COLUMN "pmApprovedAt" TIMESTAMP(3),
ADD COLUMN "pmApprovedByMemberId" TEXT,
ADD COLUMN "pmReviewerMemberId" TEXT;

-- CreateTable
CREATE TABLE "step_screenshots" (
    "id" TEXT NOT NULL,
    "subtaskId" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,
    "caption" TEXT,
    "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "kind" "ScreenshotKind" NOT NULL DEFAULT 'REAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "step_screenshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_doc_versions" (
    "id" TEXT NOT NULL,
    "knowledgeDocId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_doc_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "step_screenshots_attachmentId_key" ON "step_screenshots"("attachmentId");

-- CreateIndex
CREATE INDEX "step_screenshots_subtaskId_position_idx" ON "step_screenshots"("subtaskId", "position");

-- CreateIndex
CREATE INDEX "knowledge_doc_versions_knowledgeDocId_createdAt_idx" ON "knowledge_doc_versions"("knowledgeDocId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_knowledgeDocId_key" ON "tasks"("knowledgeDocId");

-- CreateIndex
CREATE INDEX "tasks_flowchartId_idx" ON "tasks"("flowchartId");

-- AddForeignKey
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_pmReviewerMemberId_fkey" FOREIGN KEY ("pmReviewerMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_ceoMemberId_fkey" FOREIGN KEY ("ceoMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_flowchartId_fkey" FOREIGN KEY ("flowchartId") REFERENCES "flowcharts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_pmReviewerMemberId_fkey" FOREIGN KEY ("pmReviewerMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_flowApprovedByMemberId_fkey" FOREIGN KEY ("flowApprovedByMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_pmApprovedByMemberId_fkey" FOREIGN KEY ("pmApprovedByMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_ceoApprovedByMemberId_fkey" FOREIGN KEY ("ceoApprovedByMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_knowledgeDocId_fkey" FOREIGN KEY ("knowledgeDocId") REFERENCES "knowledge_docs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_screenshots" ADD CONSTRAINT "step_screenshots_subtaskId_fkey" FOREIGN KEY ("subtaskId") REFERENCES "subtasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_screenshots" ADD CONSTRAINT "step_screenshots_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_doc_versions" ADD CONSTRAINT "knowledge_doc_versions_knowledgeDocId_fkey" FOREIGN KEY ("knowledgeDocId") REFERENCES "knowledge_docs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Same lock-down as every other table: Supabase exposes PostgREST publicly,
-- and the app itself connects as the owner role, which bypasses RLS.
ALTER TABLE "step_screenshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_doc_versions" ENABLE ROW LEVEL SECURITY;
