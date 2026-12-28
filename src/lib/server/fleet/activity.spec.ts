import { describe, expect, it, vi } from 'vitest'
import { activityV1 } from '../../../../ee/src/fleet/protocol'
import { ACTIVITY_WRITE_MS, activityHandler, createActivityRecorder, createErrorCounter, ERROR_FLUSH_MS, osActivitySchema, windowStart, type OsActivity } from './activity'

const ANSWER: OsActivity = {
  activePeople1d: 2,
  activePeople7d: 3,
  activePeople30d: 5,
  lastSignInAt: '2026-12-28T08:00:00.000Z',
  signInsByDay: [{ day: '2026-12-27', count: 1 }, { day: '2026-12-28', count: 2 }],
  activeByDay: [{ day: '2026-12-28', count: 2 }],
  errorsByDay: [{ day: '2026-12-26', count: 4 }],
  storage: { databaseBytes: 52_428_800, filesBytes: null },
}

const get = (token?: string) => new Request('http://127.0.0.1/api/fleet/activity', { headers: token ? { authorization: `Bearer ${token}` } : {} })

describe('GET /api/fleet/activity (feature activity)', () => {
  it('answers exactly Contract A without restartsByDay: ee adds those and the whole parses strictly', async () => {
    const res = await activityHandler({ token: 'local', read: async () => ANSWER })(get('local'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual(ANSWER)
    expect(activityV1.parse({ ...body, restartsByDay: [] })).toEqual({ ...ANSWER, restartsByDay: [] })
    // The os schema is the protocol's minus restartsByDay, field for field.
    expect(Object.keys(osActivitySchema.shape).sort()).toEqual(Object.keys(activityV1.shape).filter((k) => k !== 'restartsByDay').sort())
  })

  it('404 off a managed box, 401 without the exact token', async () => {
    const read = vi.fn(async () => ANSWER)
    expect((await activityHandler({ token: undefined, read })(get('x'))).status).toBe(404)
    expect((await activityHandler({ token: 'local', read })(get())).status).toBe(401)
    expect((await activityHandler({ token: 'local', read })(get('other'))).status).toBe(401)
    expect(read).not.toHaveBeenCalled()
  })

  it('privacy: a read that would carry an id, an email or a page is refused, never sent', async () => {
    const leaky = (extra: Record<string, unknown>) => activityHandler({ token: 'local', read: async () => ({ ...ANSWER, ...extra }) as OsActivity })(get('local'))
    await expect(leaky({ people: ['ada@example.com'] })).rejects.toThrow()
    await expect(leaky({ activeByDay: [{ day: '2026-12-28', count: 1, userId: 'u1' }] })).rejects.toThrow()
    await expect(leaky({ storage: { databaseBytes: 1, filesBytes: 1, topPages: ['/m/crm'] } })).rejects.toThrow()
    // Every leaf of a good answer is a count, a byte figure, a day or a time: nothing else.
    const leaves = (v: unknown): unknown[] => (v && typeof v === 'object' ? Object.values(v).flatMap(leaves) : [v])
    for (const leaf of leaves(ANSWER)) {
      if (typeof leaf === 'string') expect(leaf).toMatch(/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/)
      else expect(typeof leaf === 'number' || leaf === null).toBe(true)
    }
  })

  it('the report window is today and the 29 UTC days before it', () => {
    expect(windowStart(new Date('2026-12-28T23:59:00Z'))).toBe('2026-11-29')
    expect(windowStart(new Date('2026-03-01T00:00:00Z'))).toBe('2026-01-31')
  })
})

describe('activity recorder', () => {
  it('one write on the first request of a UTC day, then at most once an hour per member', async () => {
    let now = new Date('2026-12-28T09:00:00Z')
    const write = vi.fn(async (_u: string, _d: string, _at: Date) => {})
    const r = createActivityRecorder({ write, now: () => now })
    await r.seen('u1')
    await r.seen('u1')
    await r.seen('u2')
    expect(write.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['u1', '2026-12-28'],
      ['u2', '2026-12-28'],
    ])
    now = new Date(now.getTime() + ACTIVITY_WRITE_MS - 1)
    await r.seen('u1')
    expect(write).toHaveBeenCalledTimes(2)
    now = new Date(now.getTime() + 1)
    await r.seen('u1')
    expect(write).toHaveBeenCalledTimes(3)
    // A new UTC day writes at once.
    now = new Date('2026-12-29T00:00:01Z')
    await r.seen('u1')
    expect(write.mock.calls.at(-1)!.slice(0, 2)).toEqual(['u1', '2026-12-29'])
  })

  it('a failed write is logged once per reason, never thrown, and tried again on the next request', async () => {
    const log = vi.fn()
    const write = vi.fn(async () => {
      throw new Error('connection refused')
    })
    const r = createActivityRecorder({ write, log, now: () => new Date('2026-12-28T09:00:00Z') })
    await r.seen('u1')
    await r.seen('u1')
    expect(write).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toContain('connection refused')
  })
})

describe('server error counter', () => {
  it('counts per UTC day in memory and writes them together', async () => {
    let now = new Date('2026-12-28T23:59:59Z')
    const add = vi.fn(async (_d: string, _n: number) => {})
    const timers: Array<{ fn: () => void; ms: number }> = []
    const c = createErrorCounter({ add, now: () => now, schedule: (fn, ms) => void timers.push({ fn, ms }) })
    c.record()
    c.record()
    now = new Date('2026-12-29T00:00:01Z')
    c.record()
    expect(timers).toHaveLength(1)
    expect(timers[0]!.ms).toBe(ERROR_FLUSH_MS)
    expect(add).not.toHaveBeenCalled()
    await c.flush()
    expect(add.mock.calls).toEqual([
      ['2026-12-28', 2],
      ['2026-12-29', 1],
    ])
  })

  it('a failed write keeps the counts for the next try', async () => {
    const add = vi.fn(async (_d: string, _n: number) => {}).mockRejectedValueOnce(new Error('db down'))
    const log = vi.fn()
    const timers: Array<() => void> = []
    const c = createErrorCounter({ add, log, now: () => new Date('2026-12-28T10:00:00Z'), schedule: (fn) => void timers.push(fn) })
    c.record()
    c.record()
    await c.flush()
    expect(log).toHaveBeenCalledTimes(1)
    expect(timers).toHaveLength(2)
    c.record()
    await c.flush()
    expect(add.mock.calls.at(-1)).toEqual(['2026-12-28', 3])
  })
})
