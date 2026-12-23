-- A step on a task's checklist can now carry its own document: what the step
-- actually involves, written in the window that opens when the step is
-- clicked.
--
-- Purely additive: one nullable column, nothing existing is altered, so the
-- previous deployment keeps working against this schema. Apply it before
-- deploying the code that reads the column.

ALTER TABLE "subtasks" ADD COLUMN "description" TEXT;
