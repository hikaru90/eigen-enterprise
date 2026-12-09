-- Task closures + applause (plan/phase-projects-gtd.md, "Model changes"). One row per completed
-- task from every store: a person's or AI co-worker's own task (thought), a task assigned between
-- members (assigned), a connected agent's assignment (agent). Reopening deletes the row, so counts
-- stay honest. Company-level tables (no RLS), like assigned_tasks: every member may read the counts,
-- and the service (src/lib/server/tasks/closures.ts) never returns the title of a row that is not
-- shared. `title_encrypted` is company-sealed and only set when `shared`.
CREATE TABLE IF NOT EXISTS "task_closure" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"principal_id" text NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"task_store" text NOT NULL,
	"task_ref" text NOT NULL,
	"project_entity_id" uuid,
	"shared" boolean DEFAULT false NOT NULL,
	"title_encrypted" text,
	CONSTRAINT "task_closure_store_check" CHECK ("task_store" IN ('thought', 'assigned', 'agent')),
	CONSTRAINT "task_closure_title_check" CHECK ("shared" OR "title_encrypted" IS NULL),
	CONSTRAINT "task_closure_task_unique" UNIQUE ("task_store", "task_ref")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_closure_closed_at_idx" ON "task_closure" ("closed_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_closure_principal_closed_at_idx" ON "task_closure" ("principal_id", "closed_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "task_applause" (
	"closure_id" uuid NOT NULL REFERENCES "task_closure"("id") ON DELETE CASCADE,
	"principal_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_applause_unique" UNIQUE ("closure_id", "principal_id")
);
--> statement-breakpoint
-- Backfill. Titles are sealed per value in the app, so SQL cannot write them: backfilled rows keep
-- title NULL (a shared backfilled closure shows without its title).
INSERT INTO "task_closure" ("principal_id", "closed_at", "task_store", "task_ref", "project_entity_id", "shared")
SELECT t."user_id", t."lifecycle_completed_at", 'thought', t."id"::text,
  (SELECT te."entity_id" FROM thought_entity te JOIN canonical_entity ce ON ce.id = te.entity_id
    WHERE te.thought_id = t.id AND te.user_id = t.user_id AND ce.user_id = t.user_id
      AND ce.project_status IS NOT NULL AND ce.project_status <> 'dismissed'
    ORDER BY (ce.visibility = 'company') DESC LIMIT 1),
  (EXISTS (SELECT 1 FROM thought_entity te JOIN canonical_entity ce ON ce.id = te.entity_id
    WHERE te.thought_id = t.id AND te.user_id = t.user_id AND ce.user_id = t.user_id
      AND ce.visibility = 'company' AND ce.project_status IS NOT NULL AND ce.project_status <> 'dismissed')
   OR EXISTS (SELECT 1 FROM "user" cw WHERE cw.id = t.user_id AND cw.kind = 'coworker'))
FROM thought t
WHERE t.category = 'task' AND t.lifecycle_status = 'completed' AND t.lifecycle_completed_at IS NOT NULL
ON CONFLICT ("task_store", "task_ref") DO NOTHING;
--> statement-breakpoint
INSERT INTO "task_closure" ("principal_id", "closed_at", "task_store", "task_ref", "shared")
SELECT a."assignee_id", a."completed_at", 'assigned', a."id"::text, true
FROM assigned_tasks a
WHERE a.status = 'done' AND a.completed_at IS NOT NULL
ON CONFLICT ("task_store", "task_ref") DO NOTHING;
--> statement-breakpoint
INSERT INTO "task_closure" ("principal_id", "closed_at", "task_store", "task_ref", "project_entity_id", "shared")
SELECT g."user_id", g."completed_at", 'agent', g."id"::text,
  (SELECT te."entity_id" FROM thought_entity te JOIN canonical_entity ce ON ce.id = te.entity_id
    WHERE te.thought_id = g.thought_id AND te.user_id = g.user_id AND ce.user_id = g.user_id
      AND ce.project_status IS NOT NULL AND ce.project_status <> 'dismissed'
    ORDER BY (ce.visibility = 'company') DESC LIMIT 1),
  EXISTS (SELECT 1 FROM thought_entity te JOIN canonical_entity ce ON ce.id = te.entity_id
    WHERE te.thought_id = g.thought_id AND te.user_id = g.user_id AND ce.user_id = g.user_id
      AND ce.visibility = 'company' AND ce.project_status IS NOT NULL AND ce.project_status <> 'dismissed')
FROM agent_task_assignment g
WHERE g.status = 'completed' AND g.completed_at IS NOT NULL
ON CONFLICT ("task_store", "task_ref") DO NOTHING;
