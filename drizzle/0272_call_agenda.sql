-- A call's agenda (wish round 12-10: itinerary, stopwatch and ticks from the
-- transcript, one feature; modules/calls/agenda.ts). Ordered points — title,
-- planned minutes, when the point was started and cut off, when and by whom it
-- was ticked done — kept with the call row so every change goes through the
-- call's row-locked mutate and reaches everyone in the call on the calls
-- stream. Additive: existing calls have an empty agenda.
ALTER TABLE "call" ADD COLUMN IF NOT EXISTS "agenda" jsonb DEFAULT '[]'::jsonb NOT NULL;
