-- The makers' four hub modules leave the release (owner, 2026-12-22; they run on eigenEnterprise Cloud
-- since 2026-12-16 and 0295 switched them off). Data only, no schema change; the tables stay.
--
-- 1. Traces live only on the company's own server. The install that was the trace hub still held usage
--    traces other installs had sent it until 2026-12-18: they are deleted. On every other install these
--    tables are empty, and an install without one of them skips it.
-- 2. A recorded version of a hub module would make the loader look for a bundle the release no longer
--    ships at every start. The previous release loads its own shipped version without the record.
DO $$
BEGIN
  IF to_regclass('hub_trace_spans') IS NOT NULL THEN
    DELETE FROM "hub_trace_spans";
  END IF;
  IF to_regclass('hub_trace_daily') IS NOT NULL THEN
    DELETE FROM "hub_trace_daily";
  END IF;
  IF to_regclass('hub_trace_batches') IS NOT NULL THEN
    DELETE FROM "hub_trace_batches";
  END IF;
END
$$;
--> statement-breakpoint
DELETE FROM "kernel_official_modules"
WHERE "id" IN ('connect-hub', 'contribute-hub', 'module-hub', 'trace-hub');
