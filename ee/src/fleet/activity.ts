import { z } from 'zod'
import type { ClaimFiles } from './claims.ts'
import type { EeEvent } from '../journal.ts'
import { activityV1, reportV1, type ActivityV1, type DayCountV1, type ReportV1 } from './protocol.ts'

/**
 * Feature `activity` on ee's side: os answers everything but the restarts (GET /api/fleet/activity, strictly
 * activityV1 without `restartsByDay`); ee adds the watchdog restarts of os from its own journal. And the last
 * report that left the box, kept for the company to read (Settings → What eigenEnterprise Cloud sees, through
 * GET /v1/status `fleetReport`).
 */

/** What os says: the activity without the restarts (os can't know them). */
export const osActivityV1 = activityV1.omit({ restartsByDay: true }).strict()
export type OsActivityV1 = z.infer<typeof osActivityV1>

/** os's answer, strictly; anything else throws (the agent journals it once and reports null). */
export function osActivityFrom(raw: unknown): OsActivityV1 {
  const parsed = osActivityV1.safeParse(raw)
  if (!parsed.success) throw new Error(`os answered /api/fleet/activity with something that is not an activity: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`)
  return parsed.data
}

/** The UTC days from `days - 1` days ago through today, oldest first. */
function lastDays(now: Date, days: number): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}

/** ee's watchdog restarts of os per UTC day, the last 30 days incl. today; days without one are left out. */
export function restartsByDay(events: readonly Pick<EeEvent, 'type' | 'workload' | 'time'>[], now: Date): DayCountV1[] {
  const days = new Set(lastDays(now, 30))
  const counts = new Map<string, number>()
  for (const e of events) {
    if (e.type !== 'workload.watchdog_restarted' || e.workload !== 'os') continue
    const day = e.time.slice(0, 10)
    if (days.has(day)) counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, count]) => ({ day, count }))
}

/** The whole activity: os's answer plus ee's restarts. */
export function activityOf(os: OsActivityV1, restarts: DayCountV1[]): ActivityV1 {
  return activityV1.parse({ ...os, restartsByDay: restarts })
}

/** The last report that left the box: when it was sent and exactly what it said. */
export const sentReportV1 = z.object({ at: z.iso.datetime({ offset: true }), report: reportV1 }).strict()
export type SentReportV1 = z.infer<typeof sentReportV1>

const sentFileV1 = z.object({ version: z.literal(1), sent: sentReportV1 }).strict()

/** The stored last report; null when there is none yet. A file that doesn't parse throws, naming it. */
export async function readSentReport(f: Pick<ClaimFiles, 'readFile'>, path: string): Promise<SentReportV1 | null> {
  const raw = await f.readFile(path)
  if (raw === null) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error(`${path} is not JSON`)
  }
  const parsed = sentFileV1.safeParse(json)
  if (!parsed.success) throw new Error(`${path} is not a sent-report file: ${parsed.error.message}`)
  return parsed.data.sent
}

/** Keep the report that just left the box (it holds no secret: it is what the control plane got). */
export async function writeSentReport(f: ClaimFiles, path: string, at: string, report: ReportV1): Promise<void> {
  await f.writeFile(path, JSON.stringify({ version: 1, sent: { at, report } }, null, 2) + '\n', 0o600)
}
