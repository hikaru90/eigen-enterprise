-- Drive storage used (the Drive header, every Drive page) without summing every
-- file and revision on each navigation: drive_blob_ref keeps one row per blob a
-- file or revision points at (its size and how many rows point at it), kept
-- exact by triggers in the same transaction as every insert, update and delete
-- of drive_file and drive_revision (cascades included). storageBytes() sums
-- this narrow table instead of grouping both tables by sha256.
CREATE TABLE IF NOT EXISTS "drive_blob_ref" (
	"sha256" text PRIMARY KEY NOT NULL,
	"size" bigint NOT NULL,
	"refs" integer NOT NULL,
	CONSTRAINT "drive_blob_ref_refs_check" CHECK ("refs" >= 0)
);
--> statement-breakpoint
-- Statement-level triggers over transition tables: one upsert per distinct blob
-- per statement (a batch of 70,000 rows naming one blob updates its row once,
-- not 70,000 times). Rows whose blob did not change cancel out (+1 -1).
CREATE OR REPLACE FUNCTION drive_blob_ref_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	delta text;
BEGIN
	delta := CASE TG_OP
		WHEN 'INSERT' THEN 'SELECT sha256, size, 1 AS d FROM new_rows'
		WHEN 'DELETE' THEN 'SELECT sha256, size, -1 AS d FROM old_rows'
		ELSE 'SELECT sha256, size, 1 AS d FROM new_rows UNION ALL SELECT sha256, size, -1 AS d FROM old_rows'
	END;
	EXECUTE format('INSERT INTO drive_blob_ref (sha256, size, refs)
		SELECT sha256, max(size), sum(d)::integer FROM (%s) x GROUP BY sha256 HAVING sum(d) > 0 ORDER BY sha256
		ON CONFLICT (sha256) DO UPDATE SET refs = drive_blob_ref.refs + excluded.refs, size = greatest(drive_blob_ref.size, excluded.size)', delta);
	EXECUTE format('UPDATE drive_blob_ref r SET refs = r.refs + x.d
		FROM (SELECT sha256, sum(d)::integer AS d FROM (%s) y GROUP BY sha256 HAVING sum(d) < 0) x
		WHERE r.sha256 = x.sha256', delta);
	-- Only rows still at zero go: an add racing in between keeps its row.
	EXECUTE format('DELETE FROM drive_blob_ref r USING (SELECT DISTINCT sha256 FROM (%s) y) x WHERE r.sha256 = x.sha256 AND r.refs = 0', delta);
	RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS drive_file_blob_ref_ins ON drive_file;
--> statement-breakpoint
CREATE TRIGGER drive_file_blob_ref_ins AFTER INSERT ON drive_file REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION drive_blob_ref_apply();
--> statement-breakpoint
DROP TRIGGER IF EXISTS drive_file_blob_ref_upd ON drive_file;
--> statement-breakpoint
CREATE TRIGGER drive_file_blob_ref_upd AFTER UPDATE ON drive_file REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION drive_blob_ref_apply();
--> statement-breakpoint
DROP TRIGGER IF EXISTS drive_file_blob_ref_del ON drive_file;
--> statement-breakpoint
CREATE TRIGGER drive_file_blob_ref_del AFTER DELETE ON drive_file REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION drive_blob_ref_apply();
--> statement-breakpoint
DROP TRIGGER IF EXISTS drive_revision_blob_ref_ins ON drive_revision;
--> statement-breakpoint
CREATE TRIGGER drive_revision_blob_ref_ins AFTER INSERT ON drive_revision REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION drive_blob_ref_apply();
--> statement-breakpoint
DROP TRIGGER IF EXISTS drive_revision_blob_ref_upd ON drive_revision;
--> statement-breakpoint
CREATE TRIGGER drive_revision_blob_ref_upd AFTER UPDATE ON drive_revision REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION drive_blob_ref_apply();
--> statement-breakpoint
DROP TRIGGER IF EXISTS drive_revision_blob_ref_del ON drive_revision;
--> statement-breakpoint
CREATE TRIGGER drive_revision_blob_ref_del AFTER DELETE ON drive_revision REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION drive_blob_ref_apply();
--> statement-breakpoint
-- Backfill (the triggers above already count rows written from here on, in this transaction).
LOCK TABLE drive_file, drive_revision IN SHARE MODE;
--> statement-breakpoint
DELETE FROM drive_blob_ref;
--> statement-breakpoint
INSERT INTO drive_blob_ref (sha256, size, refs)
SELECT sha256, max(size), count(*)::integer FROM (
	SELECT sha256, size FROM drive_file UNION ALL SELECT sha256, size FROM drive_revision
) b GROUP BY sha256;
