# Incident 2026-12-07 — os.cerberusblue.com restarted three times by the watchdog

**Status:** cause found and reproduced; fix written, not released yet.
**Impact:** requests failed with 500/503 for about 1–4 minutes before each restart (11:13, 11:33, 11:38 CET). Uploads in flight were cut off.
**Version:** v0.5.66.

## Cause

A deadlock on the request pool (20 connections).

1. `GET /api/drive/files/[id]/content` reserves the request's connection for the access check and keeps it until the response is ready.
2. Reading the bytes asks where Drive keeps its files: `liveRepo().read()` (`src/lib/server/drive-files/live-storage.ts`, since `46508b6e`, 2026-12-04) runs a statement on `appSql`. Inside a request that took a **second** connection from the **same** pool, with no deadline.
3. Drive shows each image thumbnail by loading the full file. A folder with 51 JPEGs and 42 HEICs sent about 47 of these at once. Twenty got a connection, and each then waited for a second one that only the other nineteen could give back.

`/healthz` then answered 503 and ee's watchdog restarted the slot, as designed. Opening the same folder again did it again.

## Evidence

- Caddy at each restart: exactly 20 `GET /api/drive/files/<id>/content`, open for 79 s, 60 s and 225 s, one client, always from `/drive/folder/0a208527…`.
- The app log: `[db-pool] … 20 in use, 27 waiting`, then 20 in use and 0 waiting until the restart. `waiting` counts only `reserve()` calls through the gate, so statements queued inside postgres.js are invisible there.
- `pool-exhaustion.pg.spec.ts` reproduces it with a pool of 2. It hung before the fix. The same hang existed for background work on the background pool.

## Fix

Statements run directly on `appSql` have pools of their own (`DB_STATEMENT_POOL_MAX`, default 5 each for requests and background). They never wait on a reserved connection, so they always finish. This covers every `createScopedDrizzle(appSql)` user, not only Drive. Upper bound per process: 20 + 10 + 5 + 5 + 5 (auth) = 45 of the server's 100 connections, plus LISTEN and admin connections.

## Not covered by this fix

- Thumbnails still load full originals (about 1–4 MB each). Small cached thumbnails would cut the load. The process stopped at 11:13 had peaked at its 2 GB memory limit.
- A nested `withDbUser` inside a request still takes a second reserved connection. It has the 10 s deadline, so it fails loud instead of hanging.
- The 2026-12-03 outage predates `46508b6e`, so this exact statement did not cause it. Another `appSql` statement inside a request could have; that is not proven.
