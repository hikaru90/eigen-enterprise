-- The person's own "Disable mouse movement sharing" (their menu at the foot of
-- the sidebar): false = the others on a page never see their mouse pointer.
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "share_cursor" boolean NOT NULL DEFAULT true;
