-- The call-wide transcription switch (wish b9b5527f): anyone in a live call can
-- turn the transcription of the whole call off — no microphone in it is
-- transcribed while it is off, whatever each person's own switch says — and
-- back on. Everyone in the call sees it is off and who turned it off.
-- NULL: on (the default). Otherwise the participant id (a user id, or
-- guest:<id>) of whoever turned it off.

ALTER TABLE "call" ADD COLUMN IF NOT EXISTS "transcription_off_by" text;
