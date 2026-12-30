-- Search over a person's own assistant chats (assistant.conversation_search, and the few related older
-- messages a chat turn carries). The words of a message, stemmed in English and in German: a stored
-- column rather than an expression index, because under row level security the planner may not run @@
-- ahead of the owner check, so a GIN index would never be used; every read is one person's rows
-- (chat_message_user_idx). The first 100,000 characters: a tsvector holds at most 1 MB.
ALTER TABLE "chat_message" ADD COLUMN IF NOT EXISTS "search_tsv" tsvector GENERATED ALWAYS AS (to_tsvector('english', left("content", 100000)) || to_tsvector('german', left("content", 100000))) STORED;
