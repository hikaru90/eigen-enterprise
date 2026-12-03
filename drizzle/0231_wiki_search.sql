-- The company wiki's search (plan/phase-brain-wiki.md §4.2, W4): one embedding per live page, tagged
-- with the page version it was computed from (a newer page version makes it stale; the wiki pass
-- embeds it again). No lexical index: page text is sealed at rest (W5), so brain.wiki_search opens
-- the live pages and ranks them in a query (store.rankOpened) — nothing plain is stored or indexed.
CREATE TABLE IF NOT EXISTS "brain_wiki_page_embedding" (
  "page_id" uuid PRIMARY KEY REFERENCES "brain_wiki_page"("id") ON DELETE CASCADE,
  "page_version" integer NOT NULL,
  "embedding" vector(1536) NOT NULL,
  "embedded_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical): members read like the pages; only the wiki pass writes (admin pool).
ALTER TABLE "brain_wiki_page_embedding" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_page_embedding" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_wiki_page_embedding_member_read ON brain_wiki_page_embedding;
--> statement-breakpoint
CREATE POLICY brain_wiki_page_embedding_member_read ON brain_wiki_page_embedding FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
