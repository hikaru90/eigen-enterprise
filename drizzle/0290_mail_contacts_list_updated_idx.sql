-- ee:no-transaction
-- Email's audience read by change (CRM C5, coreApi 1.10.0: emailAudienceOf(ctx).changedSince): the
-- contacts of some lists after a cursor, by (updated_at, id) — one index range per list
-- (src/lib/core-modules/email/platform/audience-read.ts). Expand only: a new index, built without
-- blocking the audience's writes.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "mail_contacts_list_updated_idx" ON "mail_contacts" ("list_id", "updated_at", "id");
