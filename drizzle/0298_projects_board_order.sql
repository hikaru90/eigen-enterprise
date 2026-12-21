-- The Projects board's column order (owner 2026-12-21: "i cant reorder projects in a column"): each
-- person arranges the board for themselves — per column, the project ids in the order they dragged them
-- ({ "someday": [...], "active": [...], "completed": [...] }; src/lib/memory/projects-board.ts).
-- Their own view only: nobody else's board, focus order or project changes. Projects not in a list
-- keep the board's order below the arranged ones (memory.set_projects_board_order).
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "projects_board_order" jsonb DEFAULT '{}'::jsonb NOT NULL;
