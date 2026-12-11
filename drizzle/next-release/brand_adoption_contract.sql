-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step that moved brand onto the SDK (its 0076/0079/0080/0127/0153/0254 tables adopted
-- into mod_brand by the module host, src/lib/server/module-db-adopt.ts).
--
-- What it contracts, and why only now: the compatibility views public.brand_* the adoption left for a
-- rollback to a pre-adoption core. This file is a contract migration, so it moves the downgrade floor
-- to (at least) the adoption release: no core that reads public.brand_visual_sets (the re-skin) or
-- public.brand_social_media (the export's blobs) by that name can run after it.
--
-- No foreign key to contract: no brand table references "user" (the *_by columns are attributions,
-- text with no reference), and the FKs among brand's own tables moved with them. So brand has no
-- memberRemoved hook either: nothing cascaded from a removed member before.
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (the tables are still in public, nothing is a view, nothing is dropped).
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt brand WITHOUT leaving a view (as for recap's contract step).
--  - active-visual-set.ts and export/company/files.ts already read the table wherever it is
--    (to_regclass); they may then read mod_brand.* only.
--  - src/lib/server/db/brand.schema.ts (the core's old copy of the table definitions, kept only
--    because the generated host surface still lists it) goes once the surface is regenerated.
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY[
		'brand_guide_pictures',
		'brand_guide_decisions',
		'brand_guides',
		'brand_social_media',
		'brand_social_posts',
		'brand_visual_sets',
		'brand_corpus_staging',
		'brand_extraction_guides',
		'brand_extraction_rounds',
		'brand_extraction_sessions',
		'brand_calibration_cases',
		'brand_judge_metrics',
		'brand_validations',
		'brand_assets',
		'brand_criteria',
		'brand_glossary',
		'brand_visual_tokens',
		'brand_lexicon',
		'brand_voice_examples',
		'brand_guideline_sets'
	] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
