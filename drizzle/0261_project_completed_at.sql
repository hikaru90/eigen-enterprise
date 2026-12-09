-- When a project was completed (plan/phase-projects-gtd.md, "Done in the last 14 days"):
-- memory.company_projects lists completed projects only for 14 days, and nothing recorded
-- the moment. Set by a trigger whenever a project enters 'completed' (whichever code path
-- moves it), cleared when it leaves. Existing completed projects take their updated_at
-- (the last write, which for a completed project is at or after its completion).
ALTER TABLE "canonical_entity" ADD COLUMN IF NOT EXISTS "project_completed_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "canonical_entity" SET "project_completed_at" = "updated_at" WHERE "project_status" = 'completed' AND "project_completed_at" IS NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION canonical_entity_project_completed_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.project_status IS DISTINCT FROM 'completed' THEN
		NEW.project_completed_at := NULL;
	ELSIF TG_OP = 'INSERT' OR OLD.project_status IS DISTINCT FROM 'completed' THEN
		NEW.project_completed_at := now();
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS canonical_entity_project_completed_at ON canonical_entity;
--> statement-breakpoint
CREATE TRIGGER canonical_entity_project_completed_at BEFORE INSERT OR UPDATE OF project_status ON canonical_entity FOR EACH ROW EXECUTE FUNCTION canonical_entity_project_completed_at();
