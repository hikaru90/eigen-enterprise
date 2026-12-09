-- A person can switch off the app-wide toasts when a colleague closes a task (Memory › Settings,
-- notifications.settings_set; plan/phase-projects-gtd.md "Delivery of toasts"). Default: on.
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "task_closure_toasts_enabled" boolean DEFAULT true NOT NULL;
