-- Assigned tasks belong to a project (plan/phase-projects-gtd.md, owner decision 4:
-- one responsible person per task; who is on a project = who is responsible for
-- its tasks). Nullable: a task without a project stays as it was. The project is a
-- canonical_entity row with a project_status; deleting it clears the link.
ALTER TABLE "assigned_tasks" ADD COLUMN IF NOT EXISTS "project_entity_id" uuid REFERENCES "canonical_entity"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assigned_tasks_project_idx" ON "assigned_tasks" ("project_entity_id") WHERE "project_entity_id" IS NOT NULL;
