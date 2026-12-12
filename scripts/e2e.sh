#!/usr/bin/env bash
# Browser e2e (npm run test:e2e): test DB up + migrated, browsers installed, then Playwright.
# Each phase is a timed step (scripts/gate-step.sh); Playwright also writes its JSON report next
# to the timings, so `npm run gate:times` lists the slowest e2e files. Extra arguments go to
# `playwright test` (npm run test:e2e -- src/routes/e2e/foo.e2e.ts).
#
# Parallel: E2E_WORKERS (default 2: on a 10-core Mac, 2 workers ran the suite in 6.5 min, 4 in 9–11.5 min, serial 14.5) Playwright workers, each on its own harness stack
# (playwright.config.ts shards). Each gets its own database, cloned from a freshly
# prepared template under a prefix unique to this run (ee_e2e_<run>); the trap drops
# exactly those on exit. The shared test database is never migrated or reset here.
set -euo pipefail
cd "$(dirname "$0")/.."

export EE_GATE_RUN="${EE_GATE_RUN:-$(date +%Y%m%dT%H%M%S)-$$}"
gate="${EE_GATE:-e2e}"
reports="$(git rev-parse --git-common-dir)/ee-gate"
mkdir -p "$reports"

step() { scripts/gate-step.sh "$gate" "$@"; }

step db:up -- npm run -s db:up
step db:wait -- npm run -s db:wait
export E2E_WORKERS="${E2E_WORKERS:-2}"
export E2E_DB_PREFIX="ee_e2e_$(printf '%s' "$EE_GATE_RUN" | tr -c 'a-zA-Z0-9' '_' | tr 'A-Z' 'a-z')"
drop_dbs() { node scripts/e2e-databases.mjs drop "$E2E_DB_PREFIX" "$E2E_WORKERS" || echo "[e2e] could not drop the ${E2E_DB_PREFIX}_* databases" >&2; }
trap drop_dbs EXIT
step db:migrate -- node scripts/e2e-databases.mjs create "$E2E_DB_PREFIX" "$E2E_WORKERS"
# Official modules (plan/phase-module-releases.md §9): the host surface must be current, every
# module under modules/ is built, and the hello fixture is built twice: 0.1.0 (DISTRIBUTION) and a
# 0.2.0 variant ("module v2" heading) that official-modules.e2e.ts installs and rolls back live.
# Modules pinned in modules.lock.json (all official modules since 2026-12-12, plan/phase-module-repos.md §3) come from their repos'
# signed releases exactly as scripts/release.sh ships them: fetched + verified, then distributed into
# modules-dist/ next to the source builds (a fresh modules-dist, as in the release).
step modules:surface -- node scripts/module-build/surface.mjs --check
step modules:clean -- rm -rf modules-dist
step modules:build -- node scripts/module-build/build.mjs --all
step modules:locked -- node scripts/modules-lock.mjs fetch --out .modules-locked
step modules:distribute -- node scripts/modules-lock.mjs distribute --from .modules-locked --dist modules-dist
step modules:hello -- scripts/e2e-hello-module.sh
step playwright-install -- npx playwright install
PLAYWRIGHT_JSON_OUTPUT_NAME="$reports/playwright.json" \
  step playwright-test -- npx playwright test --reporter=list,json "$@"
