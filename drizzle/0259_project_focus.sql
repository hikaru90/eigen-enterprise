-- Project focus (plan/phase-projects-gtd.md, decision 1): a member's ranking of
-- their own active projects, written only by the owner (memory.set_project_focus).
-- Lower = higher priority; NULL = unranked. Only meaningful while the project is
-- active: the trigger clears it whenever a project leaves active (completed,
-- someday, dismissed, or no longer a project), whichever code path moves it.
ALTER TABLE "canonical_entity" ADD COLUMN IF NOT EXISTS "project_focus_rank" integer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION canonical_entity_clear_project_focus() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.project_status IS DISTINCT FROM 'active' THEN
		NEW.project_focus_rank := NULL;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS canonical_entity_clear_project_focus ON canonical_entity;
--> statement-breakpoint
CREATE TRIGGER canonical_entity_clear_project_focus BEFORE INSERT OR UPDATE OF project_status, project_focus_rank ON canonical_entity FOR EACH ROW EXECUTE FUNCTION canonical_entity_clear_project_focus();
