-- Clears the retired process statuses a second time.
--
-- The migration before this one moved every task off them. In the minutes
-- around its deployment a task could still be written with one: a browser tab
-- left open on the earlier deployment, or a connector process started before
-- it, kept running the old rule that put a task filed into a process section
-- into "PROCESS_DRAFT". The app reads such a status as the ordinary one it
-- stands for, so nothing is shown wrong; this puts the stored value right.
--
-- Data only, and safe to run more than once.

UPDATE "tasks"
SET "status" = CASE
      WHEN "status" IN ('PROCESS_DRAFT', 'PROCESS_FLOW_REVIEW') THEN 'TODO'
      ELSE 'IN_PROGRESS'
    END
WHERE "status" LIKE 'PROCESS\_%';

DELETE FROM "task_statuses" WHERE "key" LIKE 'PROCESS\_%';
