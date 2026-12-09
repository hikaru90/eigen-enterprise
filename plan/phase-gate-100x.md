# Gate 100× — test only what changed, remember what passed (2026-12-09)

Owner ask (2026-12-09): "make our ci pipeline 100 times faster". The push gate (`npm run push`,
`scripts/ci-local.sh`) takes 4–8 min and the release gate (`scripts/tag-gate.sh`) 13–24 min.
Measured from `<git common dir>/ee-gate/timings.tsv` (`npm run gate:times -- --runs 12`).

## Where the time goes (measured)

| Gate | Step | Share | Cause |
|---|---|---|---|
| push | `test:components` | ~70 % (4–5 min) | `fileParallelism: false` in `vitest.browser.config.ts`, inherited unchanged from the seed: 208 spec files run one after another in one browser. Also `cacheDir: …/<process.pid>`, so Vite optimises the dependencies again on every run |
| push | `test:unit` | ~25 % (1.5–2 min when it runs everything) | full runs caused by global triggers |
| release | `playwright-test` | ~96 % (23 min) | `calls.e2e.ts` alone takes 8½ min, `shell-walk.e2e.ts` 4 min; with 2 workers the longest file sets the floor |
| all | test-cache selection | — | the slow runs selected **all** tests: `drizzle/0255_ai_credit.sql can affect every test` (a migration **renumbered** at merge counts as an edited one), and the suite keeps one base commit that only advances on a fully green run on a clean tree, so the trigger repeats until such a run happens |

Not the cause: more Playwright workers. `scripts/e2e.sh` records that 4 workers were slower than 2
on the 10-core Mac (each worker is a full harness stack). The worker count stays at 2.

## The model

A test result is remembered per test file, keyed by what that file depends on, not by "the commit the
suite last passed on". A file whose dependencies are unchanged since it last passed is not run again,
whichever commit, branch or worktree that pass came from. Nothing is tested less: a file is skipped
only when nothing it can reach changed.

## Wave 1: four parallel workstreams (disjoint files)

| Stream | Branch | Files it owns | Done when |
|---|---|---|---|
| A components in parallel | `gate/components-parallel` | `vitest.browser.config.ts`; component specs that break when files run in parallel (root-cause fixes only) | full component suite green with file parallelism on; before/after wall time recorded; stable `cacheDir` per worktree |
| B renumbered migrations | `gate/cache-renames` | `scripts/test-cache/derive.mjs`, `derive.spec.ts`, `lib.mjs` | a migration whose SQL is unchanged and only got a new number, and a journal that only renumbers such files, count as no change; specs cover it |
| C per-file last green (Vitest) | `gate/vitest-per-file` | `scripts/test-cache/vitest.mjs`, `core.mjs`, `core.spec.ts` | unit and component suites keep a last-green commit per spec file (as e2e already does); a failed run still records the files that passed; a global trigger costs one full run, not one per attempt |
| D split the long e2e files | `gate/e2e-split` | `src/routes/e2e/calls*.e2e.ts`, `src/routes/e2e/shell-walk*.e2e.ts` and their helpers | no e2e file is expected to run longer than ~2 min; `playwright test --list` shows the same tests; verified by the next release gate (no e2e runs outside a release) |

Each stream adds its own section to `scripts/test-cache/README.md` where it changes behaviour; the
orchestrator merges the README.

## Wave 2: content manifests (wave 1 merged 2026-12-09, `5034bfec`)

A passing test file leaves a **manifest**: every input it depended on with its content hash. A file
is skipped when the commit-based selection (wave 1) says no change reaches it **or** one of its
passing manifests matches the current content exactly. Two independent proofs of "nothing it
depends on changed"; either suffices. The manifest proof works across branches, worktrees, merges,
renumbers and dirty trees, because it never looks at commits.

Manifest of a spec file:
- its import closure (the repo modules its run evaluated) and the files it read, listed or ran
  (`vitest-record.ts`), each with its git blob hash (content hash for untracked/generated files);
- **messages**: Paraglide compiles every message of a locale into one module
  (`src/lib/paraglide/messages/<locale>.js`), so that module is not hashed; instead the text of the
  message keys the closure's files name (as `derive.mjs` finds them), per locale;
- **schema**: one key for the migrations, the sorted blob hashes of every `drizzle/*.sql` that is
  not additive (`additiveMigration`), names and numbers ignored — renumbering changes nothing,
  additive migrations change nothing (the established rule), anything else changes the key; only
  for spec files whose closure reaches the database layer;
- **toolchain**: lockfile and `package.json` without the root `version` (a release bump changes
  nothing), the Vite/Svelte/TS/Vitest configs, setup files, `.npmrc`, inlang settings, `vendor/`.
A spec file whose closure could not be recorded has no manifest and is selected as before.

| Stream | Branch | Owns | Done when |
|---|---|---|---|
| E manifests for Vitest | `gate/manifest-vitest` | `scripts/test-cache/manifest.mjs` (new), `vitest.mjs`, `vitest-results.mjs`, `vitest-record.ts`, core.mjs/core.spec.ts (vitest parts) | unit + components keep up to N passing manifests per spec file in the shared record and skip on a match |
| F the two 4-minute tests | `gate/e2e-slow-tests` | `calls-guest.e2e.ts`, `calls-helpers.ts`, `shell-walk.e2e.ts` | the waiting in them is found and cut without changing what they assert; app-side delays reported, not changed |
| G manifests for e2e (after E) | `gate/manifest-e2e` | `e2e.mjs`, e2e parts of core.mjs | e2e files skip on a matching manifest built from their coverage record + harness + schema key |

Owner rule since 2026-12-09: no tests, typecheck or lint while building; the release gate is the
first run of all wave 2 code.

Not in wave 2: per-table schema attribution (needs a statement-level record of which tables each
test touched; every e2e file touches the database, so the schema key alone does not narrow e2e on a
non-additive migration). e2e recording cost: measured at the next release gate.

## Wave 3: make e2e manifests and e2e runs pay off (2026-12-09)

Found after wave 2: every e2e manifest lists `src/routes` and `modules` recursively, so adding or
removing any file there (most releases) invalidates all e2e manifests; and a full e2e run is
~46 min of test time over 2 workers, most of it Vite dev mode compiling each page on first visit,
once per worker.

| Stream | Branch | Owns | Done when |
|---|---|---|---|
| H discovery listings | `gate/e2e-listings` | `scripts/test-cache/manifest.mjs` (e2e listings), its spec, README | e2e manifests list only what the app discovers by listing: SvelteKit route files (`+*` under `src/routes`, with their directory path), the matches of runtime `import.meta.glob` patterns, and directories runtime code reads with `readdir`; a new component or helper file no longer invalidates them |
| I built-server harness (design first) | `gate/e2e-built-server` | design doc `plan/gate-e2e-built-server.md`; implementation in a later step | the doc answers: harness routes in a build, one build shared by the workers, build cost vs dev compile cost, and how the e2e record (server V8 coverage, browser coverage, requested modules, line maps) keeps working through source maps; the orchestrator approves before implementation |

## Targets

| Case | Before | After wave 1 | After wave 2 |
|---|---|---|---|
| re-push / merge / renumber, same content | 4–8 min | seconds to ~1 min | ~2–5 s |
| typical one-module change, push gate | 4–8 min | ~30–90 s | ~20–60 s |
| release gate, few files changed | 13–24 min | ~3–6 min | ~1–3 min |
| toolchain change (lockfile) | full, 4–8 min + 23 min | full, ~1.5 min + ~12 min | same |
