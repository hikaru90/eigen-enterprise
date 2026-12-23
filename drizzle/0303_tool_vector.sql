-- kernel.tool_search ranks the tools by meaning, over one vector per tool text. They lived in the
-- process only, so the first search after every restart embedded all of them again. Kept here, a
-- restart reads them back and an update embeds only the tools whose text changed.
-- key: SHA-256 of the embedding model and the tool's text; vector: little-endian float32.
CREATE TABLE IF NOT EXISTS "tool_vector" (
  "key" text PRIMARY KEY,
  "vector" bytea NOT NULL,
  "used_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical): no policy, only the server's admin connection reads and writes it.
ALTER TABLE "tool_vector" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tool_vector" FORCE ROW LEVEL SECURITY;
