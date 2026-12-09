-- Calendar: whether a person's calendar shows colleagues' events read-only (cerberus d08fe8dc). On until they turn it off.
ALTER TABLE "calendar_preferences" ADD COLUMN IF NOT EXISTS "show_colleagues" boolean DEFAULT true NOT NULL;
