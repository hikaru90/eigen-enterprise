# Projects as the company's GTD board (2026-12-09)

Owner: "the projects page should work following the principles of getting things done … at a glance that things in the company are HAPPENING." Status: **planned, owner-grilled, not built.**

## What exists today (facts)

- **Projects** are `canonical_entity` rows with `project_status` (active / someday / completed / dismissed). Each has one owner. Visibility is private or company. They also have a next action, a deadline, milestones and a task order inside the project. There are no project members and no ranking across projects.
- **Tasks** live in three stores:
  - own: `thought`, with `lifecycle_completed_at` recorded. Colleagues can read one only inside a company project.
  - assigned: `assigned_tasks`, with a single assignee and `completed_at`. It has **no project link** and only the two people involved can read it.
  - connected agents: `agent_task_assignment`.
- **Priority** is private and per task (`temporal_event.focus_rank` / `priority_quadrant`).
- Nobody can read anyone else's closed tasks. `kernel_events` holds only generic tool-call lines. Nothing says "working on project X".
- **Lightning** is per person per day (do / sort / unblock). It shows on the Dashboard, Tasks and Capture.
- **The page today** has a pinned Roadmap card and Mine/Team tabs. List, kanban and gantt exist only inside a single project. Memory lands on Tasks.

## Owner decisions (grill, 2026-12-09)

1. **Prioritization means both**: each person's **ranked projects** and their **next actions**.
2. **Closed-task counts include everything, private too, as a number only.** A private task's title never leaves its owner.
3. **The Tasks tab merges into Projects.** Todos sit at the bottom, and `/m/memory/tasks` redirects there.
4. **One responsible person per task.** Who is on a project comes only from who does what: a project's people are those responsible for its tasks. There is no member table and no multi-assignee.
5. **Team rows are sorted by tasks closed (7 days). This is the owner's call** and overrides the "no ranking" reading of *observation, not judgment*. The rows still state only observations (counts, titles), never a verdict.
6. **AI co-workers sit in the same rows, marked AI, in one ranking with people.**
7. **No pulse feed.** Instead, an **app-wide toast** when a person closes a task, with an **applause** button.
   - Every member sees it. Only closes by people toast; closes by AI still count.
   - Toasts are batched to at most one every 2 minutes ("Ana and 2 others closed 5 tasks").
   - A private task toasts without its title ("Ana closed a private task 👏").
8. **Applause** sends the closer a notification ("Ony applauded …") and stores a count on the task. The person's 👏 total for the week shows on their team row.
9. **Removals approved**: the Mine/Team tabs, the pinned Roadmap card (the Roadmap becomes the first project in every view) and the Tasks tab.

## The page (top to bottom)

1. **Lightning**: my deck, unblock cards first.
2. **Team**: one row per person or AI co-worker, sorted by tasks closed in the last 7 days.
   - Each row shows: avatar, an AI badge for co-workers, an online dot, "closed 12 · 👏 4", and a 7-day sparkline.
   - **Projects**: their top 3 ranked active projects.
   - **Next**: their top 3 next actions. Only shared tasks are titled; private ones read "+2 private".
   - Clicking a row filters the projects below to that person.
3. **Company projects**: every project I can see. The filter is Everyone / Me / a person. The views are:
   - **List (default), in GTD groups**:
     - **Stalled**: active but no next action. Shown in coral, the "needs you" colour.
     - **Active**
     - **Waiting for**: the next action is someone else's.
     - **Someday**
     - **Done in the last 14 days**
     - Each row shows the owner, the avatars of the people with tasks in it, the next action, the deadline, and how many tasks were closed this week.
   - **Kanban**: columns Active / Someday / Done. Only the owner can drag, and only their own projects; other people's cards are read-only. Stalled cards get a coral mark.
   - **Timeline**: one bar per project, from creation to deadline, with milestones. Projects without a deadline appear as a list under the chart.
   - The Roadmap comes first in every view.
4. **Todos** (mine), which absorbs the Tasks tab:
   - **Next actions**: my tasks across projects, in my focus order.
   - **Waiting for**: tasks I assigned to someone else.
   - **Inbox**: tasks with no project.
   - Then the existing assigned-to-me list, reminders and my-work rows. The Todo/Overdue segments stay.

## Model changes

- **`task_closure`** (new table): one row per completion from every path (own task, assigned task, co-worker task, connected agent).
  - Fields: `principal_id`, `closed_at`, `task_ref`, `project_entity_id` (nullable), `shared` (bool), `title` (encrypted, only when `shared`).
  - Counts read every row. Titles are readable only for rows where `shared` is true.
  - Reopening a task deletes its row, so counts stay honest.
  - Backfilled from `lifecycle_completed_at` / `completed_at`.
  - It feeds counts, the sparkline, toasts and applause.
- **`task_applause`** (new table): `closure_id`, `principal_id`, `created_at`, unique per pair.
- **`assigned_tasks.project_entity_id`** (nullable). You can assign a task inside a project, and the assignee becomes responsible for it.
- **Project focus**: `focus_rank` on the project row, written only by its owner.
- All migrations are expand-only.

## Tools (registry first; the UI is a client)

- `memory.team_overview` (read): team rows with counts, ranked projects and next actions, filtered per viewer.
- `memory.company_projects` (read): projects I can see in their GTD groups, plus their people.
- `memory.set_project_focus`: rank my own projects.
- `tasks.assign`: gains an optional `project`.
- `tasks.applaud`: applaud a closed task.
- `tasks.closures` (read): recent shared closures, with applause counts.
- View and filter are URL state (`?view=`, `?who=`).

## Delivery of toasts

- The presence heartbeat (every 25 s) also returns new closures since the client's cursor. No new socket or poller.
- The client batches them into one toast at most every 2 minutes. The toast has an Applaud button.
- A notification preference lets anyone turn the toasts off.

## Removals (announce in progress.md when shipped)

- The Mine/Team tabs.
- The pinned Roadmap card.
- The Tasks tab: `/m/memory/tasks` redirects to the Todos section.
- `/m/memory` lands on Projects.

## Build order

- **S1 data + tools**: `task_closure` and backfill, applause, project link, focus, the tools above, with tests.
- **S2 page**: Team, then projects in three views, then Todos. The Tasks merge and redirects.
- **S3 toasts**: heartbeat cursor, batching, toast, applause, notification preference.
- S1 lands first. S2 and S3 then run in parallel worktrees.
- Following the visual-approval rule: owner looks at S2/S3 in dev before any test run on the look.

## Risks I see

- **The ranking will be gamed.** Small tasks close fast, AI co-workers will top every week, and people who do big work get buried. The owner accepted this. Revisit after two weeks of use.
- **"Closed 12" includes private tasks.** It reveals how much someone does but not what. That was the owner's choice, and the counting is server-side only.
- **The close path is split three ways today.** Every completion path must write `task_closure`, or counts silently drift. One function, `recordClosure`, will be called from all three stores, with a test that walks every completion tool.
