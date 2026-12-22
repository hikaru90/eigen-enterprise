# Getting started

This page gets you from a fresh clone to making and shipping a change. Read
[What eigenEnterprise is](../product/what-it-is.md) first if you haven't.

## The stack in one line

SvelteKit (Svelte 5) and TypeScript, Postgres 16 with pgvector, Apache AGE and pg_cron, Drizzle,
Better Auth (passkeys and emailed codes), Tailwind v4 with shadcn-svelte and bits-ui, Paraglide for
translations, Vitest and Playwright for tests, LiveKit for calls.

## Prerequisites

- **Node 22** (`.node-version`; `package.json` asks for `^22.19.0`).
- **Docker**, for the test database and for building releases.
- **git** with SSH access to `github.com/hikaru90/eigen-enterprise` and, if you touch modules, the
  `hikaru90/ee-mod-<id>` repos.

## Set up a checkout

```sh
git clone git@github.com:hikaru90/eigen-enterprise.git eigenEnterprise
cd eigenEnterprise
npm ci                      # also installs the git hooks (.githooks) and compiles translations
cp .env.example .env        # then fill in the values; the file explains each group
npm run db:up               # Postgres on localhost:5433, migrated
```

The variables in `.env.example`, by group:

| Group | Variables | Notes |
| --- | --- | --- |
| Database | `DATABASE_URL`, `DATABASE_ADMIN_URL`, `APP_DB_ROLE`, `EIGEN_APP_DB_PASSWORD`, `POSTGRES_*` | The app runs as a non-superuser role so row-level security applies. |
| Origin | `ORIGIN`, `PUBLIC_APP_ORIGIN`, `PUBLIC_WEBSITE_ORIGIN` | `ORIGIN` must be `http://localhost:4173` (the e2e harness). |
| Auth | `BETTER_AUTH_SECRET`, optional `GOOGLE_*`, `GITHUB_*` | |
| Encryption | `TENANT_MASTER_KEY` | Required even locally. Never change it once secrets are stored. |
| AI | `PLATFORM_LLM_*` or `LLM_BASE_URL` / `LLM_API_KEY`, `LLM_MODEL_*` | All model calls go through the gateway. |
| Mail | `MAIL_TRANSPORT` | Leave unset. `fake` is for tests only. |
| Other | `VAPID_*`, `AGE_GRAPH_NAME`, `COMPANY_DATA_DIR`, `EE_AGENT_STATE_DIR`, analytics | |

The compose Postgres is **the test database only**. Nothing in production uses Docker.

## How you see a change working

There is **no dev server**, on purpose: `npm run dev` doesn't exist and must not be added. The app
only ever runs in the shape it runs in production (systemd, Caddy, `ee`), so "works on my machine"
and "works on a box" are the same statement.

You see a change in two ways while you build:

1. **Tests**, which is how you develop day to day:
   - `npm run test:unit` for logic and server code;
   - `npm run test:components` for Svelte components, rendered in a real browser.
2. **The e2e harness**, `npm run test:e2e -- <file>`. It starts its own throwaway Vite server on
   :4173 and a mock model gateway on :5199, runs the Playwright journey, and stops both. It never reuses
   a running server.

After a release, the change runs on the team's own boxes first, then rolls out to everyone else.

The local box `https://os.ee.localhost` is where the owner looks at UI work (owner, 2026-12-21). After
pushing UI work, run `npm run box` (`scripts/box-refresh.sh`): it builds the newest GitHub `main` plus every
official module whose `main` is ahead of its pin, installs it, and takes signed-in screenshots. It is the
only way to update the box; never install a hand-built or partial state there.

## Find your way around

| Path | What's there |
| --- | --- |
| `src/lib/kernel/` | The registry, principals, events, approvals, module activation, UI parity map |
| `src/lib/core-modules/` | Modules compiled into the core: assistant, chat-gateway, company-modules, email, members, memory, orchestrator |
| `src/lib/server/` | Services: `db/` (Drizzle schema), `llm/` (gateway), `decisions/` (Clef), `brain/`, `mcp/`, `auth.ts`, `boot.ts`, … |
| `src/routes/(nucleus)/` | The signed-in app shell: dashboard, assistant, drive, messages, calls, settings, `m/<module>/` |
| `src/routes/api/` | HTTP endpoints, including `api/mcp` |
| `src/cli/` | The `ee` registry CLI |
| `modules/` | The static wiring of core modules (`index.ts`) and boundary checks. No module source. |
| `modules.lock.json` | The official modules the core ships, pinned by version and hash |
| `contracts/` | The versioned module contract and the SDK modules build against |
| `company-modules/` | An example company-built module (`dataforseo`) |
| `templates/module-repo/` | The template every official module repo starts from |
| `ee/` | The server init: bootstrap, upgrade, rollback, backups, domains |
| `drizzle/` | SQL migrations and their journal |
| `messages/` | UI strings, `en.json` and `de.json` |
| `scripts/` | Build, release, gate, migration and module tooling |

Good first reads, in this order: `src/lib/kernel/types.ts` (what a tool is),
`src/lib/kernel/registry.ts` (how it runs), one core module's `manifest.ts` and `tools.ts` (for
example `src/lib/core-modules/assistant/`), and `modules/index.ts` (how it's all wired at boot).

## Try the registry from the command line

The `ee` CLI boots the kernel in-process against your database and runs tools as a principal:

```sh
npm run ee -- --principal <principal id> tool namespaces
npm run ee -- --principal <principal id> tool list --namespace calendar
npm run ee -- --principal <principal id> tool help calendar.create_event
npm run ee -- --principal <principal id> tool run members.list --input '{}'
```

This is exactly what the assistant does: it has one tool, `ee`, and discovers everything else through
it. Seeing the registry this way is the fastest way to learn what the product can do.

## Your first change, end to end

1. Work on a branch in a worktree under `.claude/worktrees/` (`git worktree add .claude/worktrees/<name>
   -b <name> origin/main`). Several people and agents work on `main` at once, so don't build in the main
   checkout, and never `git commit -a` there.
2. Write the test first, then the change. Follow [Building a feature](building-a-feature.md).
3. Commit only the paths you touched.
4. Push: `npm run push -- origin <branch>:main` after rebasing on `origin/main`. A plain push runs no
   gate; GitHub Actions runs no tests either.
5. The change reaches companies with the next **release**, which the owner calls and which runs the full
   gate. See [Testing and releasing](testing-and-releasing.md).

## Where to ask

Feedback on the product goes through **Make a wish** in the app. eigenEnterprise does not accept outside
pull requests; this guide is for the team.
