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

## Wave 2: content keys (after wave 1 is merged)

1. **Content-addressed results.** Key each spec file's last green result by a hash of its recorded
   dependency closure (imports from Vitest's module graph, files read/listed/run from
   `vitest-record.ts`, the toolchain lockfile) instead of a commit. Identical content then costs a hash
   lookup across branches and worktrees.
2. **Schema by structure.** Replace the remaining "non-additive migration → everything" rule with the
   migrated schema (`pg_dump --schema-only`, normalised) and the tables each test touched. The rule
   that decides what counts as additive stays until the per-table record exists.
3. **e2e recording cost.** Measure, at the next release gate, what V8 detailed coverage (`EE_E2E_DEPS`)
   adds to the e2e wall time, and record only where the record is stale if the cost is large.

## Targets

| Case | Before | After wave 1 | After wave 2 |
|---|---|---|---|
| re-push / merge / renumber, same content | 4–8 min | seconds to ~1 min | ~2–5 s |
| typical one-module change, push gate | 4–8 min | ~30–90 s | ~20–60 s |
| release gate, few files changed | 13–24 min | ~3–6 min | ~1–3 min |
| toolchain change (lockfile) | full, 4–8 min + 23 min | full, ~1.5 min + ~12 min | same |
