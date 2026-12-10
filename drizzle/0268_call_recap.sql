-- One shared recap per call (round 12-10): what happened, takeaways, to-dos — written from the call's
-- whole transcript once, regenerable, readable by every company member (a DM call's: its participants only).
CREATE TABLE IF NOT EXISTS "call_recap" (
	"call_id" uuid PRIMARY KEY NOT NULL REFERENCES "call"("id") ON DELETE CASCADE,
	"recap" text NOT NULL,
	"written_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
