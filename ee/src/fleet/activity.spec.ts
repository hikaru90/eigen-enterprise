import { describe, expect, it } from 'vitest'
import { activityOf, osActivityFrom, readSentReport, restartsByDay, writeSentReport } from './activity.ts'
import { activityV1, desiredV1, reportV1 } from './protocol.ts'

const NOW = new Date('2026-12-28T10:00:00Z')
const OS = {
  activePeople1d: 1,
  activePeople7d: 2,
  activePeople30d: 3,
  lastSignInAt: '2026-12-28T08:00:00.000Z',
  signInsByDay: [{ day: '2026-12-28', count: 1 }],
  activeByDay: [{ day: '2026-12-28', count: 1 }],
  errorsByDay: [],
  storage: { databaseBytes: 1000, filesBytes: null },
}

describe('activity (feature activity)', () => {
  it('os answer is parsed strictly: the activity without restartsByDay, nothing more', () => {
    expect(osActivityFrom(OS)).toEqual(OS)
    expect(() => osActivityFrom({ ...OS, restartsByDay: [] })).toThrow(/restartsByDay|not an activity/)
    expect(() => osActivityFrom({ ...OS, userIds: ['u1'] })).toThrow(/not an activity/)
    expect(() => osActivityFrom({ ...OS, storage: { databaseBytes: 1, filesBytes: 1, bucket: 'x' } })).toThrow()
    expect(() => osActivityFrom({ ...OS, activeByDay: [{ day: '28.12.2026', count: 1 }] })).toThrow()
    expect(() => osActivityFrom({ ...OS, activePeople1d: -1 })).toThrow()
  })

  it('restarts: watchdog restarts of os only, per UTC day, the last 30 days incl. today', () => {
    const ev = (type: string, workload: string | null, time: string) => ({ type, workload, time })
    expect(
      restartsByDay(
        [
          ev('workload.watchdog_restarted', 'os', '2026-12-28T09:00:00.000Z'),
          ev('workload.watchdog_restarted', 'os', '2026-12-28T01:00:00.000Z'),
          ev('workload.watchdog_restarted', 'os', '2026-11-29T23:59:00.000Z'),
          // 30 days back is outside (today is day 30).
          ev('workload.watchdog_restarted', 'os', '2026-11-28T12:00:00.000Z'),
          ev('workload.watchdog_restarted', 'livekit', '2026-12-27T12:00:00.000Z'),
          ev('workload.deployed', 'os', '2026-12-27T12:00:00.000Z'),
        ],
        NOW,
      ),
    ).toEqual([
      { day: '2026-11-29', count: 1 },
      { day: '2026-12-28', count: 2 },
    ])
  })

  it('the whole activity fits Contract A; more than 31 days is refused', () => {
    const a = activityOf(OS, [{ day: '2026-12-27', count: 1 }])
    expect(activityV1.parse(a).restartsByDay).toEqual([{ day: '2026-12-27', count: 1 }])
    const days = Array.from({ length: 32 }, (_, i) => ({ day: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`, count: 1 }))
    expect(() => activityOf(OS, days)).toThrow()
  })

  it('report: activity is optional and nullable; desired.activity is a boolean', () => {
    const base = { protocol: 1, eeVersion: '1.0.0', features: ['activity'], release: null, health: { os: 'healthy', reconcileError: null }, seats: null, hosts: [], disk: null, backup: null }
    expect(reportV1.parse(base)).not.toHaveProperty('activity')
    expect(reportV1.parse({ ...base, activity: null }).activity).toBeNull()
    expect(reportV1.parse({ ...base, activity: activityOf(OS, []) }).activity?.activePeople7d).toBe(2)
    expect(reportV1.parse(base).features).toContain('activity')
    expect(desiredV1.parse({ protocol: 1, pollSeconds: 60, activity: true }).activity).toBe(true)
    expect(() => desiredV1.parse({ protocol: 1, pollSeconds: 60, activity: 'yes' })).toThrow()
  })

  it('the sent report round-trips through its file; a broken file throws, naming it', async () => {
    const files = new Map<string, string>()
    const f = {
      readFile: async (p: string) => files.get(p) ?? null,
      writeFile: async (p: string, c: string) => void files.set(p, c),
      remove: async (p: string) => void files.delete(p),
    }
    expect(await readSentReport(f, '/r.json')).toBeNull()
    const report = reportV1.parse({ protocol: 1, eeVersion: '1.0.0', features: [], release: null, health: { os: 'healthy', reconcileError: null }, seats: 3, hosts: [], disk: null, backup: null })
    await writeSentReport(f, '/r.json', NOW.toISOString(), report)
    expect(await readSentReport(f, '/r.json')).toEqual({ at: NOW.toISOString(), report })
    files.set('/r.json', '{"version":2}')
    await expect(readSentReport(f, '/r.json')).rejects.toThrow('/r.json')
  })
})
