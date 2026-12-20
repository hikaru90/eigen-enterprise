-- The dashboard greeting (dashboard.greeting): the AI's short line about the company under "Good morning, A",
-- written at most once per person per (local day, day part). The last few lines a person got, newest last:
-- [{ "day": "YYYY-MM-DD", "part": "morning" | "afternoon" | "evening", "line": "…", "writtenAt": ISO }]
-- (src/lib/server/dashboard/greeting.ts). Several app units share this database, so the line lives here.
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "dashboard_greetings" jsonb DEFAULT '[]'::jsonb NOT NULL;
