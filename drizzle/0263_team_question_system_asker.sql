-- Wish 58fe92b1 (Ony): a question the company brain asks (the nightly wiki lint) is stored as
-- created_via 'system', so it shows as asked by the company brain, not by the owner, and the
-- people it is addressed to may delete it. Widens the check (expand only: every old row stays valid).
ALTER TABLE "team_questions" DROP CONSTRAINT IF EXISTS "team_questions_created_via_check";
ALTER TABLE "team_questions" ADD CONSTRAINT "team_questions_created_via_check" CHECK ("created_via" IN ('person', 'assistant', 'system'));
