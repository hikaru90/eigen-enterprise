-- A person can switch off the alert (a short jingle in the app, a notification on their devices) when a
-- scheduled call they are invited to has people or guests in it and they are not (wish round 12-10,
-- notifications.settings_set). Default: on.
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "call_waiting_alerts_enabled" boolean DEFAULT true NOT NULL;
