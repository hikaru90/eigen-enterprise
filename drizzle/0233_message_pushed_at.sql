-- Wish 0c009f9c: when a new-message push last reached a member's devices, so a read on any
-- device clears that conversation's notifications and app badge on all of them.
ALTER TABLE message_conversation_members ADD COLUMN IF NOT EXISTS pushed_at timestamptz;
