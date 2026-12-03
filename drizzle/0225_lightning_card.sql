-- Lightning questions (wishes 2026-12-03 stream M, ported from eigenMesh "Now"): one quick
-- question at a time about the person's own pile, answered in one tap. A deck of up to 12 cards
-- is written by one model call (text only; kind and target are chosen structurally), at most 3
-- decks per UTC day. hidden_until keeps a target off later decks (Not now, Keep). The payload is
-- sealed with the person's key. Private to the person: row-level security on user_id.
CREATE TABLE IF NOT EXISTS "lightning_card" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"day" text NOT NULL,
	"deck_number" integer NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"target_thought_id" uuid,
	"target_project_entity_id" uuid,
	"payload_encrypted" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"answer" text,
	"hidden_until" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lightning_card_kind_check" CHECK ("kind" IN ('do', 'sort', 'unblock')),
	CONSTRAINT "lightning_card_status_check" CHECK ("status" IN ('pending', 'answered', 'superseded', 'expired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lightning_card_deck_position_uq" ON "lightning_card" ("user_id", "day", "deck_number", "position");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lightning_card_user_status_idx" ON "lightning_card" ("user_id", "status");
--> statement-breakpoint
ALTER TABLE "lightning_card" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lightning_card" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS lightning_card_isolation ON "lightning_card";
--> statement-breakpoint
CREATE POLICY lightning_card_isolation ON "lightning_card"
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));
