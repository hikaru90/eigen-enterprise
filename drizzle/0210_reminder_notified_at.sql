-- A reminder alarms the person once per due occurrence (Contribute a9c7441f): when it last did.
ALTER TABLE "reminders" ADD COLUMN IF NOT EXISTS "notified_at" timestamp with time zone;
