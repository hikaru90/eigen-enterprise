# Module repos: every module in its own repo, over a versioned SDK

**Owner decision 2026-12-11** (see `progress.md`). No monorepo. Every module, official ones included, lives in its own repo and reaches the core only through a versioned contract. Goals: a gate tests only what changed, and the core and modules grow without growing each other's build.

## 1. Why the current boundary can't do this

Official modules already have their own signed release trains (`mod/<id>/v*`), are checked against `coreApi` when they load, and can be installed or rolled back while the app runs. The coupling is in the code:

- A module bundle takes core functions from the **host surface** (`contracts/host-surface.lock.json`): **289 core specifiers, 9,292 exports**, collected from whatever `$lib/*` the modules happen to import.
- The loader accepts a bundle only if `json.hostSurface === HOST_SURFACE_SHA256` (`src/lib/module-host/loader.ts`). An exact hash means any change to any of those exports invalidates every module bundle. Each core release rebuilds and retests all modules, so the whole bundle is coupled.
- Distinct `$lib/*` imports per module: drive 124, website 79, messages 65, brand 58, coworkers 54, email 51, calls 50, calendar 44, memory 43, repos 37, contribute 35, contacts 35, domains 31, orchestrator 28, module-hub 24, company-modules 24, traces 21, search-console 17, demo 12, recap 11, members 11, chat-gateway 10, contribute-hub 8, connect-hub 8, trace-hub 6, assistant 6.
- Most-used: `$lib/module-kit/types`, `$lib/server/db`, `$lib/paraglide`, `$lib/components/ui`, `$lib/kernel/{types,errors,principals,modules,events,registry,approvals}`, `$lib/server/llm`, `$lib/server/auth`.

The e2e step is ~96 % of the 30-minute release gate. It re-runs nearly every file because every journey passes through the shared shell, migrations and lockfile (`progress.md`, 11-2x gate-time entries). One tree and one exact-hash surface is why.

## 2. Target

| Piece | Lives in | Contains |
|---|---|---|
| **Core** | `eigen-enterprise` | kernel, shell and rendering, auth, the database host, the LLM gateway, the module host, email (carries sign-in mail) |
| **SDK** (`eigen-sdk`) | generated from the core repo, `contracts/sdk/` | the only import a module may have from the core: types, the server context, data, events, ports and embeds, i18n, the UI kit, the test kernel, contract tests |
| **Module** | `ee-mod-<id>`, one repo per module | `release.json`, code, its own migrations, tests, a vendored `vendor/eigen-sdk/` pinned to a `coreApi` version, and a release workflow that produces the signed bundle |

**Rules:**
- **R1 — SDK only.** A module imports `eigen-sdk`, its own files and npm packages, never `$lib/*`. Enforced by lint in the module repo and by the core loader (a bundle may resolve only SDK specifiers).
- **R2 — semver replaces the exact hash.** The SDK has a version (`coreApi`). Adding to it is a minor bump: old bundles keep loading. Removing or changing something is a major bump with a deprecation window (`contracts/deprecations.ts`). The loader checks the `coreApi` range only; `hostSurface` exact-match goes away once every module is on the SDK.
- **R3 — one SDK, two runtimes.** Official modules run in the core process (performance, Svelte islands). Company modules run as their own process over `eem/1`. Both see the same SDK types, and the host injects the implementation. A module could later move from one runtime to the other without code changes, wherever the surface allows.
- **R4 — module owns its data.** The schema and migrations ship in the module (`__ee_module_migrations`, already built). Core tables are reached only through registry tools or SDK reads, never through the module importing `$lib/server/db/*.schema`.
- **R5 — cross-module = ports and embeds.** A module never imports another module. Shared wire formats (e.g. `$lib/traces/payload`) move into the SDK or into the providing module's published port types.
- **R6 — UI kit is contract.** What islands use from `$lib/components/ui` becomes `eigen-sdk/ui`, versioned with the SDK (modules ship functionality, the kernel owns the look).

## 3. Gates after the split

- **Module repo gate:** its unit tests against `test-kernel`, the SDK contract tests for its `coreApi` floor, and its own browser journeys against the published core release matching that floor. It never runs another module's tests.
- **Core gate:** core tests, SDK contract tests (does this core still satisfy every published `coreApi` minor), and a smoke e2e of the default module set pinned in `modules.lock.json` (id → version + sha256 of the signed bundle). It runs no module's full suite.
- **Default module set:** a core release ships the bundles pinned in `modules.lock.json` (replaces building `modules-dist/` from source).

## 4. Steps

1. **SDK from the host surface.** Turn what official modules actually use into designed SDK entry points, grouped by concern (types, data, events, i18n, llm, auth/principals, ui, ports/embeds). Each group gets a contract test. Pull-based: each extraction adds exactly what that module needs.
2. **Pilot: recap.** Small (11 core imports) but exercises the whole contract: tools, events, a port (`recap.inbox`), i18n, a dashboard section, its own schema. Steps: SDK-only imports inside the monorepo → standalone tests (no core checkout) → its own repo → its own release → installed on a box through `kernel.module_release_install` → the core's default set pins it. **Done 2026-12-12:** recap 1.2.0 (hikaru90/ee-mod-recap, signed release) pinned in `modules.lock.json`; `modules/recap/` removed from the core.
3. **Hubs and small modules:** trace-hub, contribute-hub, connect-hub, assistant, chat-gateway, members, demo. **Pinned 2026-12-12 (batch 1, with search-console, domains, traces, module-hub, repos from step 4):** trace-hub, contribute-hub, connect-hub, demo 1.0.0 from their signed releases in `modules.lock.json`; their `modules/<id>/` removed from the core. assistant, chat-gateway and members are still core.
4. **Mid:** search-console, traces, company-modules, module-hub, orchestrator, domains, contacts, contribute, repos, memory, calendar. **Pinned 2026-12-12 (batch 1):** search-console 0.2.0, domains 1.2.0, traces 1.0.0, module-hub 1.0.0, repos 1.0.0. **Pinned 2026-12-12 (batch 2):** contacts 1.1.0, contribute 1.0.0, calendar 1.2.0. company-modules, orchestrator and memory are still core (src/lib/core-modules).
5. **Large:** calls, email-adjacent pieces, coworkers, brand, messages, website, drive. Drive, Calls and Messages first finish their unfinished 11-30 moves out of the core build. **Pinned 2026-12-12 (batch 2):** calls 1.1.0, coworkers 1.1.0, brand 1.1.0, messages 1.0.0, website 1.0.0, drive 1.1.0. Email stays core. **All 19 official modules now come from their own repos; `modules/` holds no official module source.**
6. **Drop the exact host-surface hash** once no bundle needs it.

Classification (core vs module) is decided per item in its wave. Email stays core.

## 5. Decisions (orchestrator, owner may veto)

- **D1** Repos: `hikaru90/ee-mod-<id>`, **public**, Apache-2.0 like the core (changed 12-11). The code is already public in the core repo, and boxes download releases without a token (`download.ts`). Paid curated modules will need an authenticated download source later; that is not part of this phase.
- **D2** Module repos vendor the SDK (`vendor/eigen-sdk/`, as company modules already do), pinned by `coreApi`. No package registry. A script refreshes the vendored copy.
- **D3** Pilot is recap, not trace-hub: trace-hub only runs on our hub and touches less of the contract.
- **D4** Official modules stay in process (R3). Moving them out of process is not part of this phase.
- **D5** Extraction preserves behaviour: no module loses a tool, page or setting in its move (no silent removals).
