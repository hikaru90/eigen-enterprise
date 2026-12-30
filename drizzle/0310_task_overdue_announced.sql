-- tasks.overdue is emitted once per assigned task and due day: the due day it was emitted for is kept
-- on the task, written in one transaction with the event (src/lib/server/memory/assigned-tasks/overdue.ts).
-- Tasks already overdue at the upgrade count as announced: only later ones are news. "Already" is
-- judged in the app's default time zone, as nothing here knows each person's.
ALTER TABLE "assigned_tasks" ADD COLUMN IF NOT EXISTS "overdue_announced_for" date;
--> statement-breakpoint
UPDATE "assigned_tasks" SET "overdue_announced_for" = "due_on"
WHERE "status" = 'open' AND "due_on" < (now() AT TIME ZONE 'Europe/Berlin')::date;
