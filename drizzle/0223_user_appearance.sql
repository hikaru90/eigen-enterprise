-- Wish 95027aca: a person's own appearance (light / dark / system), kept with
-- the account so the co-worker can set it (members.set_my_appearance) and it
-- follows the person to every device. No row = never chosen (the device's
-- own choice stays).
CREATE TABLE IF NOT EXISTS "user_appearance" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE cascade,
	"theme" text NOT NULL CHECK ("theme" IN ('light', 'dark', 'system')),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
