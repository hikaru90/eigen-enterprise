-- Wish 16f6c533 (Ony): edit your own answer to a team question (questions.edit_answer).
-- When the answer's text was last changed by its author; null = never edited.
ALTER TABLE "team_question_answers" ADD COLUMN IF NOT EXISTS "edited_at" timestamptz;
