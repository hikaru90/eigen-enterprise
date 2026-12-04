-- GitHub in Drive: one folder per branch (plan/github-drive-branches.md).
-- repo_source_files gains `branch`: '' is the default branch's tree (every
-- existing row, so nothing is fetched again), a branch name is a mirrored
-- branch's tree. The primary key takes it in.
ALTER TABLE "repo_source_files" ADD COLUMN IF NOT EXISTS "branch" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "repo_source_files" DROP CONSTRAINT IF EXISTS "repo_source_files_source_id_path_pk";
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "repo_source_files" ADD CONSTRAINT "repo_source_files_source_id_branch_path_pk" PRIMARY KEY ("source_id", "branch", "path");
EXCEPTION WHEN invalid_table_definition THEN NULL;
END $$;
