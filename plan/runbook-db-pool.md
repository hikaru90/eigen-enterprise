# Runbook: database pool trouble

Step 13 of [incident 2026-12-03](incident-2026-12-03-cerberus-pool-exhaustion.md). The app has two Postgres pools: **request** (HTTP requests; `DB_POOL_MAX`, default 20) and **background** (job queue, tickers, module ticks, agent and co-worker runs; `DB_BACKGROUND_POOL_MAX`, default 10). Source: `src/lib/server/db/pool-config.ts`.

## Symptoms

| What people see | What it means |
|---|---|
| A page/API answers **503** within ~10 s ("overloaded", `Retry-After: 5`) | No request-pool connection came free within `DB_POOL_ACQUIRE_TIMEOUT_MS` (default 10 000). The pool is full. (`poolExhaustedResponse`, `src/lib/server/db/http.ts`) |
| An upload ends with **408** (`code: body_stalled`) | The client stopped sending its body. Expected for bad networks. It holds no connection while it waits (`src/lib/server/http/body-deadline.ts`). |
| `GET /healthz` gives 503 `{ ok:false, reason }` | Could not reserve a request-pool connection and run `select 1` within 2 s. ee's watchdog probes exactly this path (`ee.json` → `watchdog.path`). |
| Everything hangs, no 503 | Not this failure mode any more. Check that the slot is up (`ee status`) and look in the journal. |

## What to read

1. **Journal** (on the box: `ee logs os`, or `journalctl -u ee-os-a -u ee-os-b`):
   - `[db-pool] no request database connection came free within … ms (pool size N, X in use, Y waiting)`. Each line is one 503. The same with `background` means background work is starved.
   - `[server error] …` lines with `RequestDbEndedError` / `getDb() was called outside an active request`: something used the request's DB handle after the request ended. That is a bug to fix, not a capacity problem.
2. **`substrate.health`** (admin, read only): `ee tool run substrate.health --input '{}'` or ask the agent. It shows each pool's `inUse / max / waiting`, the last watchdog restarts, and each workload's live slot and last error.
3. **Postgres** (`psql -d os` on the box):
   ```sql
   SELECT pid, usename, state, wait_event_type, wait_event,
          now() - xact_start AS in_xact, now() - state_change AS in_state, left(query, 80) AS query
   FROM pg_stat_activity
   WHERE datname = current_database()
   ORDER BY xact_start NULLS LAST;
   ```
   Look for many `idle in transaction` rows with a long `in_state`: a connection that is held but not used (the 2026-12-03 shape). Also compare `count(*)` with `SHOW max_connections;`.

## Knobs

- `DB_POOL_MAX`: request pool size (default 20). `DB_BACKGROUND_POOL_MAX`: background pool size (default 10). `DB_POOL_ACQUIRE_TIMEOUT_MS`: how long a caller waits before the 503 (default 10 000). A value that is not a positive integer stops the app at boot. It never quietly falls back.
- Keep `DB_POOL_MAX + DB_BACKGROUND_POOL_MAX` per slot, times 2 slots during a deploy, well under Postgres `max_connections` (default 100).
- To set one on an ee box (root on the server; the value is read from stdin):
  ```sh
  printf '30' | ee secret set os DB_POOL_MAX
  ```
  ee stores it, declares it for the `os` workload if it is new, and reconciles. The slot gets it on its next health-gated deploy. Check with `ee status`.
- Raising the pool size only buys headroom. If the pool is full of `idle in transaction`, look for the holder instead.

## Watchdog restarts (`ee/src/watchdog.ts`)

ee probes the live slot's `/healthz` on its declared interval. A probe fails on a non-2xx answer or on no answer within 5 s. After **3 failures in a row**, ee restarts that slot's unit and journals `workload.watchdog_restarted`. After a restart it waits a **90 s grace** before probing again. If the slot fails again within 10 min of a watchdog restart, ee does not loop: it journals `workload.watchdog_backoff` and holds off the next restart for 2, 4, 8, 16, then at most 30 min. A slot that answers during the hold is not restarted. A failed restart is journaled as `workload.watchdog_restart_failed`. The watchdog stays out of the way while ee deploys, updates or restores. These events show up in `substrate.health` → `watchdog`. The backoff memory resets when ee restarts.
