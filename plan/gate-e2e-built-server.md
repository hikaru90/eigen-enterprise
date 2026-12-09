# Gate I: e2e against one built server (design, 2026-12-09)

Stream I of `plan/phase-gate-100x.md` Wave 3. Design only; the orchestrator approves before code.

## Verdict

**Go, staged.** One `vite build` in an explicit e2e mode, shared by every shard, run with
`node`. The e2e record stays correct, because its line mapping is already source-map
generic (`coverage-lines.mjs` `prepareScript` handles maps with many sources). Three parts of
the recorder have to be rebuilt for chunks: the server recorder, per-file "own code ran", and
requested URL → source files. The import graph gets *better*: a static graph from the bundler
instead of Vite's lazy one. File-level selection gets coarser in one place (requested chunks
over-approximate). That is the safe direction: more tests run, never fewer.
Line-level selection keeps its precision. The first release run after the change is a full
run that writes a new record (record format version bump), so nothing is chosen from a record
the new recorder did not write.

## Measured / known numbers

| What | Number | Source |
|---|---|---|
| `vite build` (production env, worktree, cold `.svelte-kit/cache`) | **59.7 s wall** (84 s user) | measured here, env as `scripts/release.sh:63` |
| build output | client 297 JS / 289 maps; server 1504 JS / 1174 maps; 99 MB `build/` | measured |
| repo sources per chunk | client: max 337, 133 chunks hold >1 repo file; server: max **3673** in one chunk, 347 multi-source | measured from the `.map` files |
| source maps | already emitted (`build.sourcemap: 'hidden'`, `vite.config.ts:46`): separate `.map` files, no `sourceMappingURL` comment | measured |
| `playwright-test` step, full runs | 690–900 s typical, outliers 1055–2275 s (`timings.tsv`) | `ee-gate/timings.tsv` |
| per-test / per-page times | **missing**: `ee-gate/playwright.json` has `suites: []` (last run aborted at an error) | — |

Dev-compile cost estimated from structure, since there are no per-test times:

| Cost in dev | Size | Estimate |
|---|---|---|
| first SSR + client transform of a route, per worker | ~37 shell pages (shell-walk) + module pages, ×2 workers | ~1–3 s per first visit → **~2–4 min** per run |
| unbundled module requests, **per test** (each test gets a fresh browser context, so a cold module cache) | hundreds of `/src/...`/`/@fs/` requests per page load, ~200+ tests | ~0.3–1 s per first page per test → **~2–5 min** |
| dependency optimizer re-optimize / reload mid-test (`vite.config.ts:38-43`) | occasional | flake source, not time |
| built server instead | one 60 s build (runs while DBs migrate and modules build: `modules:build` ~40–70 s) | **~0 s on the critical path** if run in parallel with `modules:build` |

Expected gain: **~4–9 min** off a ~12–15 min `playwright-test`, plus fewer dev-only flakes.
The first release run measures it. Add `e2e:build` as its own `gate-step` row, and have the
recorder write per-test durations (Playwright JSON already has them when the run completes),
so the second run can compare.

## 1. Dev-only behaviour today, and how the e2e build carries it

Every guard is on `dev` from `$app/environment` (false in any build):

| Where | What | In the e2e build |
|---|---|---|
| `src/routes/api/e2e/harness/{sign-in-code,verification-link,ensure-credentials,inbox,mail,contribute-share,traces-tick}/+server.ts` (e.g. `sign-in-code/+server.ts:8`) | harness APIs, 403 outside dev | guard → `e2eHarness` |
| `src/routes/api/e2e/graph-scale/{live,spend/*}/+server.ts:7` | graph-scale harness | guard → `e2eHarness` |
| `src/routes/(nucleus)/e2e-harness/embed/+page.server.ts:15` | embed test page, 404 outside dev | guard → `e2eHarness` |
| `src/lib/server/e2e/verification-link-store.ts:15,20,31,36` | records sign-in codes / links | guard → `e2eHarness` |
| `src/lib/server/auth/deliver-code.ts:39,44` (`deps.dev` from `auth.ts`) | records the OTP instead of failing when no mail is configured | pass `e2eHarness` |
| `src/lib/server/auth.ts:61` | prints auth links to the terminal | stays `dev` (not needed by tests) |
| `src/lib/server/auth.ts:84,290` | `baseURL`/passkey origin from `ORIGIN` outside dev | **prod behaviour**: ORIGIN is set per shard (`playwright.config.ts`), so this is fine and closer to prod |
| `src/hooks.server.ts:83` | cross-site form check off in dev | **prod behaviour, on**: same-origin tests pass; a test that fails here has found a real bug |
| `src/lib/pwa/register.ts:11` | SW type module vs classic | prod behaviour |
| `MAIL_TRANSPORT=fake` (`src/lib/server/env/private-env.ts`) | env, not dev-gated | unchanged, per shard |
| `vite-e2e-deps.mjs` (`apply: 'serve'`, `EE_E2E_DEPS=1`) | the recorder | replaced, see §4 |

**The explicit mode (no fallback, fails loud):**

| Piece | Rule |
|---|---|
| `src/lib/server/e2e/harness-mode.ts` | `export const e2eHarness = dev \|\| __EE_E2E_HARNESS__`. A compile-time constant: in a prod build the harness code is dead code and tree-shaken out, as today |
| `vite.config.ts` `define` | `__EE_E2E_HARNESS__: JSON.stringify(process.env.EE_BUILD_MODE === 'e2e')`. Any other value of `EE_BUILD_MODE` except unset throws |
| output dir | the e2e build writes `.e2e-build/` (adapter-node `out`, set from `EE_BUILD_MODE`), never `build/`, so `scripts/release.sh` cannot package it |
| runtime double key | in e2e mode, `hooks.server.ts` throws at start unless `EE_E2E_HARNESS_RUN=1` is set (only `playwright.config.ts` sets it). A copied e2e build will not serve |
| release guard | `scripts/release.sh` fails if `build/` contains the e2e sentinel string (`ee-e2e-harness-build`, written by the define into the server chunk) |

## 2. One build, many shards

| Concern | Answer |
|---|---|
| entry | adapter-node (`svelte.config.js:1,14`); prod runs `node build/index.js` (`ee/src/spec.ts:247`). e2e runs `node .e2e-build/index.js` |
| port | adapter-node reads `PORT`/`HOST` at runtime: `PORT=${sh.e2ePort} HOST=127.0.0.1` replaces `vite dev --port … --strictPort` (`playwright.config.ts` `shardServers`) |
| env | private env is read at runtime (`$env/dynamic`); the only `$env/static/*` import is `PUBLIC_POSTHOG_*` (`src/lib/analytics/posthog-client.ts:3`), set at build as `release.sh:63` does. The per-shard `env` block passes through unchanged (DATABASE_URL, ORIGIN, mocks, dirs, livekit) |
| database | unchanged: `scripts/e2e-databases.mjs` creates one DB per shard, passed as `DATABASE_URL` |
| who builds | `scripts/e2e.sh` adds `step e2e:build` (in the background, alongside `modules:surface`/`modules:build`, joined before `playwright-test`). Playwright never builds |
| static files | adapter-node serves `client/` with immutable caching. Every test's fresh context still downloads chunks, but they are ~300 bundled files instead of hundreds of modules per page |
| freshness | `.e2e-build/BUILD_INPUT` holds the tree hash of the inputs. `playwright.config.ts` refuses to start when it differs from `HEAD`'s worktree (fails loud, never a stale build) |

## 3. Cost

A build costs 60 s, once, off the critical path. Dev costs roughly 4–9 min per run (§ numbers,
estimated). Selected-only runs (a few files) gain least: there the build is the floor. Skip
the build when the selection is empty (already the case: `e2e.mjs` exits before Playwright).

## 4. The e2e record against a built server (the deciding question)

| Record part | Dev today | Built server | Lost / changed | Line-level OK? |
|---|---|---|---|---|
| **server V8 coverage** | Inspector `Session` inside the Vite process (`vite-e2e-deps.mjs:177-183`), `/__e2e-deps/take` middleware | `node --import scripts/test-cache/server-recorder.mjs .e2e-build/index.js`: same Session plus a side HTTP port (`EE_E2E_DEPS_PORT`, per shard) for `take`/`graph`. `e2e-test.ts:21` calls that port | nothing | yes |
| **server line mapping** | inline map per module (`inlineSourceMap`) | read `<chunk>.js.map` next to the script URL (hidden maps already emitted). `prepareScript` already maps many sources per script | none, if the e2e build sets `minify: false` for the server (it is unminified already) | yes |
| **"own code ran" (`ranOwnCode`, `inner`)** | per script = per module; the module body is the outer function | a chunk holds up to 3673 modules; module bodies are chunk top level and run once at import | rewrite per **file**: a file is `inner` when a function whose start maps into it ran, excluding the chunk's top-level range. Export getters no longer exist (Vite SSR only) | yes |
| **module-level code timing** | SSR modules load lazily: a module body runs during the first test that needs it | all of the server chunk's module bodies run at start | module-level execution is no longer attributed to a test. This is already the README rule: "only code inside functions counts". `startup.json` must keep counting **function** code only, not module bodies, or every module-level change would select the whole suite. Module-level hunks go, as today, to the importer rule | yes (function lines); module-level → file rule |
| **browser block coverage** (`browser-coverage.ts`) | inline map per served module | chunk `.js.map`: served only for e2e (the e2e build uses `sourcemap: true`, or the recorder reads the map from disk by chunk path, preferred: no extra request) | client is minified: inlined/merged functions blur function boundaries. Use `minify: false` in the e2e build (costs bundle size only, and that does not matter in e2e) | yes |
| **requested modules** (`requested`, `fromUrl`) | URL = source file | URL = chunk → all repo `sources` of its map (client max 337/chunk) | **over-approximates**: a file counts as requested when any file in its chunk is. File-level selection gets coarser (safe: more tests). Line-level is unaffected (comes from coverage) | yes |
| **import graph** (`graph().importers`, Vite `moduleGraph`) | only the modules the run loaded | static graph from Rolldown at build (`generateBundle`: `getModuleInfo(id).importedIds` + `dynamicallyImportedIds`), written to `.e2e-build/graph.json` | gains: complete, run-independent | n/a |
| **`noMap`** | code without an inline map | code whose chunk has no mapping into the repo (e.g. code inlined into a vendor chunk) | constant inlining by tree-shaking: a constant-only module may have no mapped lines at all. Same as today's constant-only rule: followed through importers | file rule |
| **`fnLines` / `importLines`** | from coverage and the committed file | unchanged (from the map, and from `source-lines.mjs` on the committed file) | — | yes |
| **content manifests** (`manifest.mjs`, `e2e.mjs recordContent`) | closure = coverage + requested + test imports + startup + disk reads + listings, as repo paths | same inputs, still repo paths. Requested gets larger (chunk siblings) → more manifest entries, so somewhat more manifest misses | add `vite.config.ts`, `svelte.config.js` and the build mode to the e2e toolchain hash (already global triggers) | n/a |
| **record compatibility** | — | the per-file `inner`, startup and requested semantics change | bump the record version: old records are ignored, the first run is a full recording run | — |

**Plainly:** the record stays correct. All attribution comes from V8 coverage through source
maps the build already writes. The two real changes are per-file attribution inside chunks and
chunk-level requests, and both err toward running more. If the per-file `inner` split cannot
be made exact, the fallback is *not* to drop it: mark the chunk's files `noMap`, so they go to
the file rule, and say so in the run summary.

## 5. Plan

| Stream | Branch | Owns (disjoint) | Done when |
|---|---|---|---|
| I1 build mode | `gate/e2e-build-mode` | `vite.config.ts` (define, outDir, minify/sourcemap for e2e), `src/lib/server/e2e/harness-mode.ts`, the 13 guarded files in §1, `auth.ts` deps wiring, `hooks.server.ts` runtime double key, `scripts/release.sh` sentinel check | `EE_BUILD_MODE=e2e npm run build` → `.e2e-build/` with harness routes live behind `EE_E2E_HARNESS_RUN=1`; prod build has no sentinel; unit tests for `harness-mode` and the release check |
| I2 recorder for chunks | `gate/e2e-chunk-recorder` | new `scripts/test-cache/server-recorder.mjs`, `coverage-lines.mjs` (external-map loader, per-file inner), `browser-coverage.ts`, a Rolldown plugin `scripts/test-cache/build-graph.mjs`, `e2e.mjs` (record version, chunk→sources for requested), README | unit specs on a fixture bundle: per-file inner, chunk-requested expansion, startup = functions only; record version bumped |
| I3 harness wiring | `gate/e2e-harness-built` | `playwright.config.ts` `shardServers` (node entry, PORT/HOST, deps port), `scripts/e2e.sh` (`e2e:build` step in parallel, freshness file), `src/routes/e2e/e2e-test.ts` (deps URL) | config points at `.e2e-build/`, freshness check fails loud; `vite-e2e-deps.mjs` removed (announced: replaced, not dropped) |

Order: I1 and I2 in parallel. I3 after both. One release tag verifies all three.

**First release run verifies it:** the record version bump forces a full recording run.
Check, in this order: (1) `e2e:build` row in `timings.tsv`; (2) every e2e file passes on the
built server; failures from the CSRF check or the auth origin are prod bugs and get fixed, not
bypassed; (3) `playwright-test` wall time against the 690–900 s band; (4) record sanity:
`e2e.mjs --dry-run` against a one-line function change selects ≤ what the last dev record
selected for a comparable change, and `noMap` lists no `src/` files except inlined constants.
If (2) fails broadly, revert I3 only (the harness goes back to `vite dev`; I1/I2 are inert
without it). That revert is a fix on `main` before the gate is re-run, never a new version.

## Risks

| Risk | Mitigation |
|---|---|
| harness code reaching a prod build | compile-time constant + separate outDir + runtime double key + release sentinel check |
| tests rely on dev-only leniency (CSRF off, `baseURL` undefined) | run with prod behaviour; treat failures as bugs (that is a gain) |
| HMR/boot re-compose assumptions (`boot.ts:41,150`) | none in a build; code paths only get simpler |
| stale build tested | `BUILD_INPUT` tree hash checked at Playwright start |
| per-file attribution in 3673-source server chunk is slow | prepare each chunk map once per run (as now per script); measure in the first run |
| coarser requested set → more manifest misses | accepted; Stream H's listings cut the larger cause |
| `minify: false` e2e build differs from the shipped client | e2e already differs (harness mode); the shipped build is covered by the box journey / upgrade rehearsal |
