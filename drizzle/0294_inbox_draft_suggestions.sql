-- An AI-prepared reply is a suggestion on its mail until a person takes it up (wish 2026-12-18):
-- while `suggested`, it is not in Drafts, and it goes when its mail is archived, trashed or
-- marked spam. Rows written before this stay false: AI drafts already in Drafts stay there. Add-only.
ALTER TABLE "inbox_drafts" ADD COLUMN IF NOT EXISTS "suggested" boolean DEFAULT false NOT NULL;
