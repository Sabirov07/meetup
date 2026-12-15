-- A process stops needing a section, and stops needing statuses of its own.
--
-- Two things were wrong with the first shape. A process had to be filed in a
-- special section to be one, when the team's work already lives in sections
-- they chose; and it moved through five extra statuses, when the team already
-- has the statuses it moves work through.
--
--   tasks.isProcess      any task, in any section, can be a process.
--   workspaces.*         the PM reviewer and the CEO are set once for the
--                        workspace, since a process no longer has a section
--                        to take them from.
--
-- Additive, so the deployment before this one keeps working: the section
-- columns it reads (spaces.pmReviewerMemberId, spaces.ceoMemberId) are left
-- in place and are simply no longer read. They are dropped later.

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN "isProcess" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "workspaces" ADD COLUMN "ceoMemberId" TEXT,
ADD COLUMN "pmReviewerMemberId" TEXT;

-- AddForeignKey
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_pmReviewerMemberId_fkey" FOREIGN KEY ("pmReviewerMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_ceoMemberId_fkey" FOREIGN KEY ("ceoMemberId") REFERENCES "workspace_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Every task that is a process today stays one: it carries a goal or a flow,
-- or it sits in a process section.
UPDATE "tasks" t
SET "isProcess" = true
WHERE t."goal" IS NOT NULL
   OR t."flowchartId" IS NOT NULL
   OR EXISTS (SELECT 1 FROM "spaces" s WHERE s."id" = t."spaceId" AND s."isProcess");

-- The workspace takes its reviewers from whichever section named them first.
UPDATE "workspaces" w
SET "pmReviewerMemberId" = (
      SELECT s."pmReviewerMemberId" FROM "spaces" s
      WHERE s."workspaceId" = w."id" AND s."pmReviewerMemberId" IS NOT NULL
      ORDER BY s."position", s."createdAt" LIMIT 1),
    "ceoMemberId" = (
      SELECT s."ceoMemberId" FROM "spaces" s
      WHERE s."workspaceId" = w."id" AND s."ceoMemberId" IS NOT NULL
      ORDER BY s."position", s."createdAt" LIMIT 1);

-- The five process statuses are retired. A task in one goes to the ordinary
-- status nearest in meaning: not yet agreed is "to do", anything from building
-- onwards is "in progress". Done was always the ordinary COMPLETED.
UPDATE "tasks"
SET "status" = CASE
      WHEN "status" IN ('PROCESS_DRAFT', 'PROCESS_FLOW_REVIEW') THEN 'TODO'
      ELSE 'IN_PROGRESS'
    END
WHERE "status" LIKE 'PROCESS\_%';

DELETE FROM "task_statuses" WHERE "key" LIKE 'PROCESS\_%';
