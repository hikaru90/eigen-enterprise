# Module releases: each module ships on its own

**Status:** DRAFT v3, 2026-11-30. The owner said yes to the direction; this rewrite states it plainly. Nothing is built yet.

**Owner's words (2026-11-30):**
- "From the start I wanted the modular architecture. The problem now is we have a monolith. Every time I want to deploy something and build a new module, I have to rebuild the whole thing, and the build takes like 30 minutes … So please change it so that we can have different modules which all have their own releases."
- "i dont want separate resources for the modules. they should use the same db. they should just talk to the kernel for it to store the things they want to store"

## 1. The goal

A change to one module, say Contacts, is released and running on a box within minutes. Nothing else is rebuilt, re-tested or restarted, and the core's version doesn't change.

## 2. Today

- **The app is built as one piece.** eigenEnterprise is one SvelteKit app. All 22 modules (`modules/`) are compiled into it: `modules/index.ts` imports every module, and their pages live in `src/routes/(nucleus)/…` (100 pages, 278 endpoints). SvelteKit fixes its pages at build time.
- **One database.** All modules keep their data in tables of the same Postgres database (213 tables, one `drizzle/` migration folder). They reach it through the core's shared connection. **This stays as it is.**
- **So any change ships as a whole new release.** It goes through the full gate, a full build and a restart of the whole app. v0.5.49 spent 13m 37s in the gates and 3m 54s in the GitHub build, plus the box upgrade.
- **Even the release commit pays for a full gate.** `[release] vX.Y.Z` only changes the version number in `package.json` and `package-lock.json`, but the test cache treats the lockfile as touching everything, so it re-runs every test.

Modules that companies vibe-code on their own box (`phase-upgrades-u2.md`) already load at runtime without a rebuild. **Our own modules never got that path.** This plan gives it to them.

## 3. What we are building

**The core** is what everything stands on and changes rarely: kernel and registry, sign-in and members, the shell (frame, navigation), the assistant and its memory, and two new parts:
- **the module loader**, which adds a module to the running app;
- **the page host**, which shows a module's pages.

**A module** is a package built from its folder `modules/<id>/`. Its bundle holds:
- its manifest (id, version, the core version it needs);
- its tools (what people, the CLI and the agent can do);
- its pages and endpoints;
- its new migrations.

It is built and signed on its own and has its own version number.

**One process, one database, as today.** A module runs inside the app, not as its own server. It uses the same tables in the same database, through the connection the kernel gives it when it loads. When a module brings a migration, the kernel runs it on that database.

**Pages keep their URLs.** The core keeps one generic route that hands `/m/<id>/…` (and today's addresses like `/drive` and `/messages`) to the module that owns them. The module's page code (its load, form actions and Svelte component) moves almost unchanged.

**What modules may use from the core is a named list:**
- `@eigen/host` on the server: database connection, AI gateway, events, files, errors;
- `@eigen/ui` in the browser: buttons, forms, design tokens.

That list is the contract. It is versioned, so a module says which core versions it works with. Today modules reach into the core's insides (`$lib/…`); after this they only use the list.

## 4. How a module release works, start to finish

1. Change something in `modules/contacts/`.
2. `npm run push` sees that only Contacts changed and runs **only Contacts' tests**.
3. Tag `mod/contacts/v1.4.3`. CI builds **only Contacts**, signs it and publishes it.
4. On the box, Settings → Updates shows "Contacts 1.4.3" on its own line. Installing it, from the page, the CLI or the agent (`kernel.module_release_install`):
   1. checks the signature;
   2. runs Contacts' new migrations;
   3. loads the new code;
   4. switches Contacts' tools and pages over.

   The rest of the app keeps running.
5. `kernel.module_release_rollback` puts the previous Contacts back the same way.

Core changes (kernel, shell, assistant) still go through the normal core release.

## 5. Steps

| # | Step | Done when | Size |
|---|---|---|---|
| **1** | **The release commit costs no test time** | • The test cache ignores the version number in `package.json` and `package-lock.json`.<br>• `npm run gate:times` also shows the GitHub build and the box upgrade, so "push → running" is one measured number. | a day |
| **2** | **The loader and the page host** | • The core exposes `@eigen/host` and `@eigen/ui`.<br>• The kernel loads a signed module bundle: tools, pages, migrations. It swaps a new version in and rolls back while the app runs.<br>• Modules are built, signed and tagged one by one, and the three tools (status, install, rollback) exist.<br>• **Proof:** a small test module with a page, a table and a tool is installed, upgraded and rolled back on a box without a core restart. | about a week |
| **3** | **Contacts first** | • Contacts is out of the core build, with the same URLs, tools and data, and its tests are green.<br>• A Contacts-only change goes from push to running on ee-one in **5 minutes or less**. | days |
| **4** | **All other modules** | • Each module is moved the same way: pages and endpoints out of `src/routes`, `$lib` imports onto `@eigen/host`, its own tests and releases.<br>• One module per worktree, in parallel.<br>• Nothing is removed: every URL, tool and event stays. | mostly mechanical |
| **5** | **The core is just the core** | • A boundary check fails if the core imports a module.<br>• The core's gate runs core tests plus one quick check per module. | small |

Each module ships on its own from the day it moves; it doesn't have to wait for step 4 to finish.

**Order of the moves** (smallest first):
1. Contacts.
2. Calendar, traces, recap, repos, demo, module-hub.
3. Website, brand, contribute, domains.
4. Calls, messages, drive, email, coworkers.

## 6. What stays the same

- **One database, the same tables, no data moves.** Existing migrations stay in `drizzle/`, and new ones ship with their module.
- **One app process on the box.** No new services and no extra memory.
- **Every URL, tool, event and CLI command.**
- **Company-built modules (U2)** keep running in their own sandbox, because their code is unreviewed. Ours is signed by us, so it runs inside the app.

## 7. Risks

- **A module change can't break other modules, but a crash can still take the app down**, as today, since everything shares one process. That's acceptable for our own signed code.
- **The named list is a contract.** If the core changes something on it, or upgrades Svelte, affected modules have to be rebuilt. CI rebuilds all our modules against every core release candidate.
- **Version combinations:** a signed `DISTRIBUTION.json` pins the core and module versions tested together, and fresh installs get exactly that set. A box may run a newer module if the module says it works with that core.
- **Old code stays in memory after a swap.** A replaced module version's code is kept in memory until the next app restart, because Node can't unload it. That's harmless at module-release frequency.
- **The one technical unknown** is rendering, on the server, a page the core didn't compile, and bringing it alive in the browser. Step 2's proof settles it before any real module moves.

## 8. Decisions (orchestrator, 2026-11-30; the owner may veto)

- **D1** One process and one database. The kernel gives modules the connection and runs their migrations, and existing tables stay where they are (owner).
- **D2** Modules use only `@eigen/host` and `@eigen/ui`, which are versioned with the core.
- **D3** Pages keep their URLs and move almost unchanged, behind the core's generic route.
- **D4** One repo, with releases per module through `mod/<id>/vX.Y.Z` tags; CI builds only the tagged module.
- **D5** Company-built modules keep their sandbox. Ours run inside the app.
- **D6** Step 1 ships first and on its own.

## 9. Step 2 design: the contract (orchestrator, 2026-11-30; `contracts/official-module.ts`)

**Module source keeps SvelteKit's shape.**
- A moved page tree goes to `modules/<id>/routes/<url path>/` with the same files (`+page.server.ts`, `+page.svelte`, `+layout.server.ts`, `+layout.svelte`, `+server.ts`, `[param]`, `[...rest]`), minus the route group.
- `./$types` imports become `$lib/module-kit/types`. Everything else moves as is.
- The module declares its `mounts` (URL prefixes it owns, `page` or `api`).

**The build** (`scripts/module-build/`, `npm run module:build -- <id>`) writes `dist/modules/<id>/<version>/`:
- `module.json`: format, id, version, coreApi, hostSurface hash, commit, mounts, css, migration tags.
- `server.mjs`: esbuild, ESM. Every import of a host-surface specifier (`$lib/…`, `@sveltejs/kit`, `$app/environment`, `$env/…`) becomes a read of `globalThis[HOST_SURFACE_GLOBAL][specifier]`, so there is one copy of every stateful core module (db pool, request context, kernel). Svelte components are compiled for the server with the module's own Svelte. The default export is an `OfficialModuleDefinition`: manifest, tools, routes with their loads, actions, endpoints and server render.
- `client/`: one island entry per page and per embed, each a self-contained bundle (no shared chunks: two islands of one module on screen together share no shim state). It holds the page wrapped in the module's own layouts, its own Svelte runtime and its own copy of the UI components. `$app/*` maps to small island shims that call the core router through `window.__eigenIslandHost`.
- The module's own Tailwind CSS, against the core's design tokens.
- `migrations/`: the drizzle/ format, with the same lint.

**The host surface** is generated (`scripts/module-build/surface.mjs`) from what module code imports:
- `src/lib/module-host/surface.generated.ts`: the core imports each module namespace and sets the global at boot;
- `contracts/host-surface.lock.json`: the specifiers and export names, hashed into every bundle.

The gate fails when they are stale. A bundle built against another surface is refused by the loader, loudly.

**The loader** (`src/lib/module-host/`, kernel side):
- **Where bundles live:** the default versions are under `<app>/modules-dist/<id>/<version>/`, which the core release ships, with `modules-dist/DISTRIBUTION.json` naming them. Installed ones are under `$EE_STATE_DIR/official-modules/<id>/<version>/`, downloaded from the box's release source and checked against the release key.
- **Loading a version:**
  1. check `module.json` (format, coreApi, hostSurface);
  2. run its pending migrations with the app's owner connection, one transaction per file, with bookkeeping in `drizzle.__ee_module_migrations`;
  3. import `server.mjs` with native `import()`;
  4. register its tools (unregistering the previous version's first);
  5. swap its routes into the mount table;
  6. call `stop()` on the old version and `start()` on the new.

  All of this happens while the app runs.
- **What it records:** `kernel_official_modules (id, version, previous_version, installed_at, installed_by)`, which is what boot loads.
- **Rollback** is to the recorded previous version, refused when a newer migration is `-- ee:contract`.
- **Tools:** `kernel.module_release_status`, `kernel.module_release_install {id, version}` and `kernel.module_release_rollback {id}` (owner/admin, `approvalAlways` for install and rollback), each with a ui-parity entry.

**The page host** (core routes):
- **Forwarders:** each mount prefix gets a thin forwarder in `src/routes`: `<prefix>/[...path]/+page.server.ts` + `+page.svelte` for pages, `<prefix>/[...path]/+server.ts` for api. A forwarder only re-exports `$lib/module-host/page.ts` / `endpoint.ts`. Generic `/m/[moduleId]/[...path]` and `/api/m/[moduleId]/[...path]` cover new modules with no core change.
- **The page `load`:** it resolves the route, runs the module's layout loads and page load (`parent()` chained), renders the island on the server, and returns `{ island: { id, version, client, css, html, head, props } }`.
- **`actions`:** a Proxy that dispatches any action name to the module.
- **`IslandHost.svelte`:** it prints the server HTML and hydrates the island's client entry on mount. It calls `update(props)` when the core's data changes, which covers invalidation and form results.
- **Client files** are served from `/_modules/<id>/<version>/…` with immutable caching.

**Specs and moved modules.** Specs keep importing module source directly. Moved modules are no longer in `modules/index.ts`; the loader registers them at boot from their bundles. The e2e harness builds every moved module before the dev server starts (`npm run module:build -- --all`, seconds per module).

**Streams** (step 2; each in its own worktree; the shared contract is `contracts/official-module.ts`):
- **A, build:** `scripts/module-build/**`, `src/lib/module-kit/**` (types and island shims), the surface generator and its lock. Fixture: `contracts/fixtures/official-modules/hello/` (one page with a layout, a form action, an endpoint, a table, a tool).
- **B, loader:** `src/lib/module-host/{loader,migrations,store,tools,registry-swap}.ts`, migration 0206, boot wiring, the three tools.
- **C, page host:** `src/lib/module-host/{page,endpoint,mounts,assets}.ts`, `src/lib/components/island-host.svelte`, the generic forwarders and the `/_modules` route.
- **Then integration (orchestrator):** hello built by A, loaded by B, rendered by C in the e2e harness: page, action, endpoint, tool, migration, a version swap and a rollback with no restart.

## 10. Moving a module out of the core (the recipe, from the Contacts pilot)

1. **Wiring:** `modules/<id>/release.json` (id, version `1.0.0`, coreApi `^1.0.0`, mounts), and `modules/<id>/official.ts` (`{ manifest, tools, start?, stop? }`). Approval gating and system seeding are data on the manifest (`approvalGated`, `system: true`).
2. **Routes:** `git mv` the module's pages and endpoints from `src/routes/(nucleus)/…` and `src/routes/api/…` into `modules/<id>/routes/<url path>/`, with their specs. `./$types` imports become `$lib/module-kit/types`.
3. **Forwarders:** the core keeps one thin forwarder per mount: `<prefix>/[...path]/+page.server.ts` + `+page.svelte` and `<prefix>/[...path]/+server.ts`, copied from Contacts'. Mounts under `/m/<id>` and `/api/m/<id>` need none.
4. **Static wiring:** remove the module from `modules/index.ts`. Specs and the CLI register it from source (`src/lib/module-host/source.ts`).
5. **The core stops importing the module** (`modules/moved-boundary.spec.ts`). Core code that used it either moves into the module, or uses its registry tools or events. A small core-owned helper the module needs stays in the core (as Email's `mailbox-access.ts` did for Contacts).
6. **Tables stay in the core schema** (`src/lib/server/db/<id>.schema.ts`) until a module needs its own migration; new migrations then go in `modules/<id>/migrations/`.
7. **Checks:**
   - regenerate the surface: `node scripts/module-build/surface.mjs`;
   - `npm run module:build -- <id>`;
   - the module's unit, component and e2e specs, and the pinned-cut specs;
   - `npm run check`, eslint, `contract:check` and `surface:check`.

   No URL, tool, event or behaviour may change.

## 11. Step 2c: ports and embeds (orchestrator, 2026-11-30; found by the first wave of moves)

The first wave hit two kinds of coupling that `modules/index.ts` used to solve by hand:
- **Live objects passed between modules:** repos writes its copies into Drive through a port; recap sends through chat-gateway's Telegram client and allowlist.
- **One module's UI inside another page:** traces' card in Settings → Company and its notice on the dashboard; calendar's proposal card in the Email inbox.

Tools and events cover neither without changing behaviour, so the contract grows two small, general parts.

**Ports: in-process capabilities modules give each other.**
- **Name and type:** a port is named `<provider-id>.<name>` (e.g. `drive.source-writer`). Its TypeScript type lives in the core, `src/lib/ports/<provider-id>.ts` (types only), so provider and consumer compile against the same interface without importing each other. Those files are part of the host surface, so they are versioned with the core.
- **Providing:** an official module provides ports from `official.ts` (`ports(ctx) → { name: impl }`). A static core module still in `modules/index.ts` provides them through the same registry (`providePort`), so it doesn't matter whether the provider has moved yet.
- **Consuming:** consumers call `ctx.ports.get(name)` **at call time** (never cached across calls), so a provider's version swap is picked up. A missing or switched-off provider throws `port_unavailable` with a sentence; it never silently degrades.
- **Lifecycle:** `tools(ctx)` and `start(ctx)` get the same `ctx` (registry, modules, activations, events, approvals, ports). `stop()` is unchanged.

**Embeds: one module's island placed inside another page.**
- **Source:** the module declares `embeds/<name>/+embed.server.ts` (`load`, `actions`) + `+embed.svelte`. Its global name is `<id>.<name>`.
- **Placing it:** a host page (core or module) loads it with `loadEmbed(event, '<id>.<name>')` and renders `<ModuleEmbed embed={…} />`. The embed's load gets the host page's event (its URL and params).
- **When the module is off or not loaded,** the embed is `null` and nothing renders, the same as a switched-off plugin.
- **Embed form actions** post to `/_embed/<id>/<name>?/<action>` (a core route with the same Proxy dispatch as pages). `use:enhance` then invalidates the host page.
- **ui-parity** scans embed actions as `/(nucleus)/_embed/<id>/<name> ?/<action>`. Entries that moved keep their tools; only the key changes.

## 12. What stays in the core, learned from the moves (orchestrator, 2026-11-30; the owner may veto)

The waves show which modules are infrastructure the app itself stands on. Those stay core: switching one off would break sign-in or the agent, and the activation switch must never be bypassed.

- **Email stays core.** It carries the app's own mail (sign-in codes, fresh-session checks, invites, notifications) through Owlery and the mail platform. "Email off" must never lock the owner out. A later split could move the inbox UI into a module while sending stays core.
- **Co-workers wait for Messages.** The core's Memory and dashboard reach into co-worker code, and co-workers use Messages' live stream and typing board. They move after Messages provides those as ports.
- **Already core by design (§3):** kernel, members, assistant/orchestrator, chat-gateway, memory, company-modules.

## 13. Step 2d: client host services (orchestrator, 2026-11-30; found by Messages and Calls)

An island runs its own Svelte runtime. That is what lets a module ship on its own, and since 2026-11-30 every client entry is self-contained, so one module can show several islands. But an island cannot see the core's browser-side state or router. Messages and Calls need three things from the core in the browser, all through `window.__eigenIslandHost` (additive to `IslandHostApi`):

1. **Navigation lifecycle:**
   - `beforeNavigate(cb)` (with `cancel()`, covering link clicks, Back and unload) and `afterNavigate(cb)`, both registered with the core router. The module-kit `$app/navigation` shim maps them, and each island's registrations are dropped on destroy.
   - Without this, Back would leave a live call.
2. **Shell flags from a module page:**
   - A module page's load may return `shell: { … }` from a fixed, typed list (start: `callTab: boolean`, which hides the shell for the call tab).
   - The page host lifts it into the core page data, where the nucleus layout reads it today. Nothing else from module data reaches the shell.
3. **Client services:** shared live browser state the core owns (live calls, own presence, company presence, presence focus). The core registers each as a plain service (`get()`, `subscribe(fn) → unsubscribe`, methods) in a client registry. Islands reach them through `IslandHostApi.service(name)`.
   - The module-kit has one bridge per service, so module code keeps calling `getLiveCalls()` etc. In island builds those imports resolve to a bridge that keeps an island-side `$state` in sync with the core service.
   - The list of bridged specifiers is part of the contract (versioned with the host surface).
   - A missing service throws `service_unavailable`.

**After 2d:** Messages and Calls move (their WIP commits are on `worktree-agent-a98e6567368398fa1` / `worktree-agent-a5f19b13df5d2d97d`), then co-workers onto Messages' ports.

**The cost to revisit:**
- Self-contained entries made Contacts' client code 4× larger (137 → 512 KB gzipped) and its build 2 → 14 s.
- The fix to try is one shared Svelte runtime per module with per-island shim instances bound through a context, which keeps isolation without duplicating the runtime.
