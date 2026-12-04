# Incident 2026-12-03 — os.cerberusblue.com hung after repeated Drive uploads

**Status:** resolved by restart 21:27 CET; root cause open (fix plan below).
**Impact:** os.cerberusblue.com fully unresponsive (every page, API, MCP, background jobs) for roughly **19:15 → 21:27 CET (~2 h 10 min)**. No data loss found. Uploads in flight at the time failed.
**Detection:** a person at Cerberus Blue noticed and told the owner. No alert fired.
**Version:** v0.5.56 on slot b (started 13:59 CET the same day; v0.5.57/58 were never installed there). The Drive upload manager (3 parallel uploads) was not on the box yet; it arrived with 0.5.59.

## What people saw

The site didn't load. Requests through Caddy hung until the browser gave up. The process was "active (running)" in systemd, so nothing looked wrong from the outside.

## Timeline (CET)

| Time | Event |
|---|---|
| 09:39 | Earlier version: an upload of a large folder reports "107 items weren't uploaded" (wish `2f1f8623`). |
| 13:59 | v0.5.56 starts on `ee-os-b`. |
| 18:19 | "36 items weren't uploaded" reported from `/drive/folder/22e8d6a8…` (triaged as a duplicate of `2f1f8623`). |
| 18:30–18:50 | Caddy logs a cluster of aborted proxy responses on Drive routes from one client IP (repeated upload/download attempts). |
| 18:44–19:14 | 11 pooled DB connections run their last query (drive listings, `set_config('app.current_user_id')`, the layout's `brand_visual_sets` read) and are **never used again**. |
| 19:04 | Last normal log line (`[repos] tick`). |
| 19:16 | First `job-queue tick timeout after 300000ms`; from then on every tick times out or is skipped. |
| ~19:15 → 21:27 | Site down. |
| 21:25 | Diagnosis over SSH. |
| 21:27 | `systemctl restart ee-os-b`. HTTP 302 in 0.5 s, ticks clean, 12 idle DB connections. |

## Diagnosis (what was measured)

- **Host healthy:** load 0.06, disk 13 %, RAM 6.3 GB available, inodes 4 %, no failed units. Caddy, Postgres, livekit and the website workload were fine.
- **App process stuck, not crashed:** `node build/index.js` at 0 % CPU, RSS ~850 MB. `curl http://127.0.0.1:4101/` timed out after 8 s, so Caddy wasn't the problem.
- **Postgres idle:** one active query (the probe itself), 0 lock waits, 13 idle `postgres.js` connections. The database wasn't slow. The app had stopped asking it anything.
- **cgroup memory:** `memory.max` reached **632 times** (peak = the 2 G cap), with `oom_kill 0`. The process was squeezed against its limit but never killed.
- **`DB_POOL_MAX` unset → pool of 10.**

## Root cause

**Every HTTP request holds one pooled DB connection for its whole lifetime, including the time spent reading the request body.** A slow or stalled request therefore pins a connection. Ten of them pin the whole pool, and from then on every request, every background tick (they share `appSql`) and every MCP call waits in `appSql.reserve()` forever. There is no acquire timeout, so nothing errors. It all just hangs.

- `src/hooks.server.ts:209` calls `appSql.reserve()` before `resolve()` and releases in `finally`, after the handler returns.
- `modules/drive/routes/api/drive/upload/+server.ts` awaits `event.request.formData()` (a body of up to 110 MB) inside that window, then copies each file twice more (`file.arrayBuffer()` → `Buffer.from`).
- **Trigger:** repeated large folder uploads on v0.5.56 (before the parallel upload manager). **0.5.59 now brings that manager (3 uploads in parallel per tab, kept running in the background), which raises upload concurrency: the P0 deadlines are in the same release, and the P1 upload cap matters more now.** Bodies that stall (a flaky client, an aborted XHR the server never sees closed, or a process starved by memory pressure) never finish, so their connections never come back.
- **Amplifier:** each in-flight 100 MB upload costs ~2–3× its size in heap. A few in parallel push the 2 GB cgroup to its limit (632 hits), which slows everything, so more requests are in flight longer and hold more connections.

**Not yet proven:** which await each of the 11 held connections was stuck in. Their last queries say "request started, did its DB reads, then waited on something that isn't the DB": the upload body (most likely) or memory-starved rendering. Reproducing it (fix plan step 1) settles this before the fix lands.

## Why it lasted two hours

1. Nothing noticed. systemd only sees "process alive", and there's no health probe that touches the pool.
2. Nothing failed loudly. Waiting for a free connection has no timeout, so there was no error, no 503 and no log line beyond the tick timeouts.
3. Background work shares the request pool, so jobs died with it and nothing could alert from inside.

## Fix plan

Ordered by what stops a recurrence first. TDD throughout (guardrail): every step starts with a failing test.

### P0 — It can't hang like this again

1. **Reproduce first (test).** Integration spec with `DB_POOL_MAX=2`: open two upload requests that send headers and half a body, then stall. Assert that (a) a third ordinary request is still served, and (b) the stalled ones end with an error within the body deadline. Fails today. Every step below must turn it green.
2. **Don't hold a connection while reading a body.** Reserve the request connection **lazily**, on the first `getDb()` use, not in the hook before `resolve()`. Body-heavy routes (Drive upload, avatar/logo/attachment/social uploads, `drive_save_file_bytes`) read and validate the body **before** their first DB call. Same RLS behaviour: the reservation still gets `set_config('app.current_user_id')` on first use and is released in the same `finally`.
   - *Follow-up, not P0:* move from per-request reservations to per-transaction (`set_config(..., true)` inside `begin`) so a long LLM call or stream never pins a connection. Bigger change, needs its own plan.
3. **Fail loud on pool exhaustion.** Waiting for a connection gets a deadline (e.g. 10 s). On expiry the request gets **503** "The company app is overloaded; try again in a moment." plus a log line naming the pool size, how many are waiting, and the routes currently holding connections. No silent hang, and no fallback either: the request fails explicitly.
4. **Deadline on request bodies.** An upload body that sends no bytes for 30 s (or exceeds a total of size ÷ minimum rate) is aborted with 408 and its connection and memory freed. Set at the adapter/route level, not by trusting the client.
5. **Background work gets its own pool.** Job queue, notification dispatch, repos and module ticks use a separate pool (default 10; agent runs hold one across each LLM call), so request pressure can't stop jobs and a stuck job can't take down requests.

### P1 — Memory: uploads that don't triple in RAM

6. **Stream uploads to disk.** Parse multipart as a stream: each file goes straight to a temp file in the blob store (hashing as it goes), then into the blob store by rename. Peak memory per upload becomes a few MB instead of ~2–3× the file. **This reverses the 12-03 decision** "platform `formData()` over a custom parser". The incident is the reason. Announce it to the owner (no silent choices).
7. **Server-side upload concurrency cap.** At most N (e.g. 4) upload bodies in progress per instance. Above that, answer **429 with `Retry-After`** and have the upload manager wait and retry (it already has Retry), so a big folder queues instead of piling up. One person's folder upload can't starve the company.

### P1 — Detection and self-recovery

8. **A real health check.** `/healthz` reserves a connection with a 2 s deadline and runs `select 1`. 200 on success, 503 with the reason otherwise. It reads the pool, not just "process alive".
9. **ee restarts a hung slot.** ee probes `/healthz` (verify whether ee already has a probe hook; add one if not). After 3 failures in a row it restarts the slot and records an event. That turns a two-hour outage into about a minute.
10. **Tell someone.** On a health-triggered restart, notify the owner (push/email via the notifications module) with the pool snapshot from step 3. Add `pool: { size, inUse, waiting }` to the existing `[job-queue] heartbeat` log.
11. **Read tool for the snapshot** (CLI parity, top priority): `ee kernel.health` / a registry read tool returning pool, memory-pressure and tick state, so the agent and CLI can diagnose without SSH.

### P2 — Headroom and runbook

12. **Stopgap now:** set `DB_POOL_MAX=20` for os.cerberusblue.com (Postgres `max_connections` has room: 13 used of the default 100). It only buys headroom, not a fix. Ship as box config.
13. **Runbook** in `ee/` docs: the diagnostic sequence used tonight (units → local curl → `pg_stat_activity` idle-since → cgroup `memory.events` → journal ticks), and "restart the slot" as the first remedy.

### Out of scope / owner decisions

- Raising the os workload's 2 GB memory cap. Step 6 should make that unnecessary. Revisit only if the box needs it after.
- Whether a person should see "the app is busy, retrying" in the upload tray when they hit the cap (step 7). The default is to queue silently with progress shown.

## Verification once fixed

- The repro spec (step 1) is green, plus a unit spec for the acquire deadline (step 3) and the body deadline (step 4).
- Load check on the test box: 3 tabs × folder upload of 50 files at 80 MB with throttled, half-aborted connections. The site stays responsive, memory stays under 1 GB, and no 503 appears for ordinary pages.
- Kill-test: deliberately stall the pool on the test box. ee restarts the slot within ~1 min and the owner gets the notice.
