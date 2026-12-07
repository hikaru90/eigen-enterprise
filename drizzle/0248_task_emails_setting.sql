-- A person can turn the mails about tasks off (Memory › Settings, notifications.settings_set). Default:
-- on, as before: one mail when a task is given to them, one when a task they gave out is completed.
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "task_emails_enabled" boolean DEFAULT true NOT NULL;
