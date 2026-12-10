-- The email job queue's state (Owlery's worker-status-service): the last background tick (the worker's
-- heartbeat — the queue runs on the app's global job-queue tick, no second process) and whether an admin
-- paused it. One row, id 'mail'.
CREATE TABLE IF NOT EXISTS "mail_queue_state" (
	"id" text PRIMARY KEY NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"paused_by" text,
	"paused_at" timestamp with time zone,
	"last_tick_at" timestamp with time zone,
	"last_tick_pid" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
