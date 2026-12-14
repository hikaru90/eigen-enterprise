-- A person can switch off the notification (bell + devices) for each new mail arriving in the inbox of a
-- mailbox they own or are assigned to (wish 30d8194f, notifications.settings_set). Default: on.
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "new_mail_notifications_enabled" boolean DEFAULT true NOT NULL;
