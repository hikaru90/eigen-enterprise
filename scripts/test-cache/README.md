# Test cache: only what a change can affect

Owner, 2026-11-26: "only things that are changed get retested… we need a cache."

The push and release gates no longer run every test every time. Each suite remembers the
commit it last passed on (a clean tree, nothing uncommitted) and runs only the tests that
the changes since then can reach. The record lives beside the gate stamps, in
`<git common dir>/ee-gate/test-cache/`, shared by every worktree.

| Suite | Runs | How it knows what a test depends on |
|---|---|---|
| unit (`ci › test:unit`) | `vitest.mjs unit` | Vitest's import graph (`vitest list --changed <base>`), plus the files each spec **reads, lists or runs** (recorded by `vitest-record.ts` on every gate run: `fs` reads, directory listings, `child_process` calls) |
| components (`ci › test:components`) | `vitest.mjs components` | Vitest's import graph |
| browser e2e (release gate) | `e2e.mjs` | Recorded per e2e file on every gate run: the server code that **executed** (V8 coverage of the dev server, `vite-e2e-deps.mjs`) and the modules the browser **requested**, plus the dev server's import graph |

## When everything runs anyway

- `EE_GATE_FULL=1 npm run push -- …` (or no record yet, or the recorded commit is gone).
- Toolchain and shared inputs change: `package.json`, the lockfile, `vite`/`vitest`/`playwright`/`svelte`/`tsconfig` configs, `drizzle/`, `messages/` (Paraglide compiles all messages into one module every page loads), `vendor/`, this folder.
  - **Except a release bump:** when `package.json` / `package-lock.json` differ from the base only in the root version (the `[release] vX.Y.Z` commit), selection ignores them (`isVersionBump` in `core.mjs`). No test depends on the version's value. Vitest's own `--changed` would still run every spec for a `package.json` change (its default `forceRerunTriggers`), so `vitest.mjs` hands Vitest the filtered change list through `vcs-provider.mjs`. Specs that read `package.json` from disk still re-run.
- e2e only: the harness (`src/routes/e2e/` files other than `*.e2e.ts`, `scripts/mock-*`, `e2e.sh`, the migrate/ensure scripts), `static/`, `src/app.html`, and any file whose code ran while the dev server started (a change there can break every test).

## How the e2e record decides

A changed file `F` re-runs an e2e file when that file's recorded run executed `F`, or
executed a file that imports `F` (a changed constant is read there; re-export barrels and
constant-only modules are followed through to whoever runs code). An e2e file with no
record (new, or not importing `test` from `./e2e-test`) always runs. A changed e2e file
runs itself.

Limits, by design of the approach: code that runs only on a timer (the once-a-minute email
tick) is attributed to whichever test was running then; a test that depends on something
no code path reaches (a file the server sends as is) is covered by the global triggers
above, not by the record.

## Line-level record (e2e)

Every journey passes the shell, the home page and the module manifests, so "it ran `F`"
selects most of the suite for a change there. The recording run therefore also notes **which
lines** ran (`coverage-lines.mjs`): V8 block coverage (`detailed: true`) of the dev server, and
Chromium block coverage of every page of every context the worker's browser opens
(`browser-coverage.ts`, over CDP so pages shared by serial tests are split per test), each
mapped back through the module's inline source map (Vite serves and evaluates every module with
one; `@jridgewell/trace-mapping` reads them). Only code inside functions counts: not the module
body, Vite's SSR wrapper, or its export getters. A Svelte component's template and instance
script run inside its component function, so they are function lines; its imports and
`<script module>` are module level.

Record (all lines 1-based, ranges `[first, last]` inclusive, sorted and merged):

- `raw-<worker>.jsonl`, one entry per take: `{ file, files, inner, lines: { "<repo file>": [[a, b], …] } }`
  (`lines`: executed inside functions, server and browser merged).
- `startup.json`: `{ files, inner, lines }`, the same for server start.
- `graph.json`: as before plus `fnLines` (per file, the lines inside any function the coverage
  saw, run or not), `importLines` (lines of import declarations, parsed from the committed file
  by TypeScript or Svelte's parser, `source-lines.mjs`) and `noMap` (files whose code ran without
  a source map, so they have no line data).
- `fn-<worker>.jsonl`: the browser's `fnLines` / `noMap`, merged into `graph.json` at the end.

A line with code of its own counts as executed when that code ran. A line without a mapping
inside a function (Svelte static attributes, the middle of a multi-line template literal,
comments, types) counts as executed when the nearest mapped line above or below it ran.

`lines.mjs` (pure) turns a change into tests: `parseZeroContextDiff` reads
`git diff -U0 --no-renames <base>`, `hunkLines` gives the old lines a hunk touches (a pure
insertion after L touches L and L+1), `classifyHunks` splits them into function lines,
module-level lines and import-only hunks (old and new lines all import declarations; the new
side needs `importLinesOf` on the file as it is now), and `testsHitByLines` selects the tests
that executed a changed function line and hands back module-level hunks, import-only hunks and
files without line data (`unmapped`) for the file-level rule.

Limits: a popup's code that ran before its CDP session attached is not recorded; a changed line
in a function no recorded test ran selects nothing (that is the point); module-level and
import-only changes are the caller's rule, not decided here.

## Reading it

`npm run gate:times` shows, under the step timings, what each suite ran and why
("12 of 1270 file(s) — 3 changed file(s) since abc"). The e2e gate also prints each
selected file with the reason ("it ran modules/email/inbox/service.ts").
