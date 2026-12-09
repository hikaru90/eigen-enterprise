import type { ServerResponse } from 'node:http'
import type { Readable } from 'node:stream'
import { spawn } from 'node:child_process'
import { mustRun, type System } from './system.ts'

/**
 * A website app's own database for the company export (plan/phase-export.md
 * §3): every app that declares `postgres` gets a database and login named after
 * it (reconcile.ts ensureDatabase). The os has no rights on those databases, so
 * ee dumps one on request as plain SQL (`pg_dump --format=plain`, no owners, no
 * grants: it restores into any Postgres) and streams it over the control
 * socket — `GET /v1/apps/database?workload=<app>`. A dump that fails half-way
 * cuts the response, so the client sees an incomplete body, never a short file.
 */

export type DumpProcess = (database: string) => { stdout: Readable; done: Promise<void> }

export const pgDumpPlain: DumpProcess = (database) => {
  const child = spawn('runuser', ['-u', 'postgres', '--', 'pg_dump', '--format=plain', '--no-owner', '--no-privileges', '--no-password', database], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (d) => (stderr = (stderr + String(d)).slice(-4000)))
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', (err) => reject(new Error(`pg_dump: ${err.message}`)))
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump ${database} failed (exit ${code}): ${stderr.trim()}`))))
  })
  return { stdout: child.stdout, done }
}

/** The database an app workload's login owns (same name rule as reconcile.ts databaseEnv). */
export const appDatabaseName = (workload: string) => workload.replace(/-/g, '_')

export async function appDatabaseExists(sys: System, workload: string): Promise<boolean> {
  const db = appDatabaseName(workload)
  const out = await mustRun(sys, 'runuser', ['-u', 'postgres', '--', 'psql', '-tAq', '-c', `SELECT 1 FROM pg_database WHERE datname = '${db}'`])
  return out.trim() === '1'
}

/** Streams the dump into `res` (status 200 once pg_dump started); a failure after that destroys the response. */
export async function streamAppDatabase(dump: DumpProcess, workload: string, res: ServerResponse): Promise<void> {
  const { stdout, done } = dump(appDatabaseName(workload))
  res.writeHead(200, { 'content-type': 'application/sql; charset=utf-8' })
  try {
    for await (const chunk of stdout) {
      if (!res.write(chunk)) await new Promise<void>((r) => res.once('drain', () => r()))
    }
    await done
    res.end()
  } catch (err) {
    done.catch(() => {})
    res.destroy(err instanceof Error ? err : new Error(String(err)))
  }
}
