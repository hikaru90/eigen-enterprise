-- ─── Everyone's assistant chats, for the reads that ask for them (also in src/lib/server/db/enable_rls.sql; keep identical) ──
-- Members read each other's chats with the assistant (owner, 2026-12-30). Only a transaction that
-- sets app.company_chats (src/lib/server/chat/conversation-search.ts, companyChats) sees the
-- colleagues' rows; every other read stays the person's own, so no chat is ever continued, listed
-- or remembered as somebody else's. Writes stay the owner's.
DROP POLICY IF EXISTS chat_session_company_read ON chat_session;
--> statement-breakpoint
CREATE POLICY chat_session_company_read ON chat_session
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND current_setting('app.company_chats', true) = 'on'
  );
--> statement-breakpoint
DROP POLICY IF EXISTS chat_message_company_read ON chat_message;
--> statement-breakpoint
CREATE POLICY chat_message_company_read ON chat_message
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND current_setting('app.company_chats', true) = 'on'
  );
