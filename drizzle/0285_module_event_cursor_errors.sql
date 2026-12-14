-- kernel_module_event_cursor (migration 0179) now also serves the official modules' event
-- subscriptions (plan/phase-crm.md C0, src/lib/module-host/subscriptions.ts): kernel.module_subscriptions
-- shows per module why delivery of its head event fails (last_error, null while healthy) and how
-- many events were dropped after failing for 24 h (dropped). Additive: the previous release never
-- writes either column.
ALTER TABLE "kernel_module_event_cursor" ADD COLUMN IF NOT EXISTS "last_error" text;
ALTER TABLE "kernel_module_event_cursor" ADD COLUMN IF NOT EXISTS "dropped" integer DEFAULT 0 NOT NULL;
