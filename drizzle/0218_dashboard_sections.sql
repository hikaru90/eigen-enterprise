-- Wish 57d4249f: the dashboard is the person's inbox, one section per sidebar entry. Each person
-- hides/shows and reorders the sections (dashboard.set_sections): { hidden: [...], order: [...] }
-- (src/lib/dashboard/sections.ts). Empty = every section, in sidebar order.
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "dashboard_sections" jsonb DEFAULT '{"hidden":[],"order":[]}'::jsonb NOT NULL;
