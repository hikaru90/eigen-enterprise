import { describe, expect, it } from 'vitest'
import { stableEventId } from '$lib/server/backups/health'
import { serverAlertItems, tickWatchdogNotice, type WatchdogNoticeDeps, type WatchdogRestart } from './watchdog-notice'

const NOW = new Date('2026-12-04T12:00:00Z')
const restart = (id: string, time: string, workload = 'os', type: WatchdogRestart['type'] = 'workload.watchdog_restarted'): WatchdogRestart => ({
  id,
  time,
  type,
  workload,
  message: `restarted ee-${workload}-b.service: GET /healthz failed 3 times in a row (last: no answer within 5s)`,
})

function deps(restarts: WatchdogRestart[] | null, owner: string | null = 'owner-1') {
  const events = new Map<string, { type: string; payload: Record<string, unknown> }>()
  const pushes: Array<{ userId: string; title: string; body: string; url: string; tag: string }> = []
  let pushFails: string | null = null
  const d: WatchdogNoticeDeps = {
    restarts: async () => restarts,
    hasEvent: async (id) => events.has(id),
    emit: async (e) => void events.set(e.id, { type: e.type, payload: e.payload }),
    ownerId: async () => owner,
    push: async (userId, p) => {
      if (pushFails) throw new Error(pushFails)
      pushes.push({ userId, ...p })
    },
    now: () => NOW,
  }
  return { d, events, pushes, failPush: (why: string) => void (pushFails = why) }
}

describe('tickWatchdogNotice: the owner hears when ee restarts a hung slot', () => {
  it('not under ee: nothing to do', async () => {
    expect(await tickWatchdogNotice(deps(null).d)).toEqual({ managed: false })
  })

  it('records each restart once and pushes the owner once', async () => {
    const { d, events, pushes } = deps([restart('e1', '2026-12-04T11:50:00Z')])
    expect(await tickWatchdogNotice(d)).toEqual({ managed: true, recorded: ['e1'], pushErrors: [] })
    expect(pushes).toEqual([
      expect.objectContaining({ userId: 'owner-1', title: 'eigenEnterprise was restarted', url: '/m/website/settings', tag: 'server-watchdog' }),
    ])
    const ev = events.get(stableEventId('substrate.watchdog:e1'))!
    expect(ev.type).toBe('substrate.watchdog_restarted')
    expect(ev.payload).toMatchObject({ eeEventId: 'e1', workload: 'os', at: '2026-12-04T11:50:00Z', ownerId: 'owner-1', pushError: null })
    expect(await tickWatchdogNotice(d)).toEqual({ managed: true, recorded: [], pushErrors: [] })
    expect(pushes).toHaveLength(1)
  })

  it('names an app by name and says so when the restart itself failed', async () => {
    const { d, pushes } = deps([restart('e2', '2026-12-04T11:00:00Z', 'shop', 'workload.watchdog_restart_failed')])
    await tickWatchdogNotice(d)
    expect(pushes[0]!.title).toBe('The app “shop” hung and could not be restarted')
  })

  it('leaves restarts older than a day alone (a first tick never floods the owner)', async () => {
    const { d, pushes, events } = deps([restart('old', '2026-12-02T11:00:00Z')])
    expect(await tickWatchdogNotice(d)).toEqual({ managed: true, recorded: [], pushErrors: [] })
    expect(pushes).toEqual([])
    expect(events.size).toBe(0)
  })

  it('a push that cannot be delivered is recorded with its reason, not retried', async () => {
    const { d, events, failPush } = deps([restart('e3', '2026-12-04T11:59:00Z')])
    failPush('no live subscription')
    expect(await tickWatchdogNotice(d)).toEqual({ managed: true, recorded: ['e3'], pushErrors: ['no live subscription'] })
    expect(events.get(stableEventId('substrate.watchdog:e3'))!.payload['pushError']).toBe('no live subscription')
  })

  it('no owner yet: recorded, the reason kept', async () => {
    const { d, events } = deps([restart('e4', '2026-12-04T11:59:00Z')], null)
    await tickWatchdogNotice(d)
    expect(events.get(stableEventId('substrate.watchdog:e4'))!.payload['pushError']).toBe('the company has no owner yet')
  })
})

describe('serverAlertItems: the bell items', () => {
  it('one item per recorded restart, keyed by its event', () => {
    expect(
      serverAlertItems([
        { id: 'k1', payload: { workload: 'os', at: '2026-12-04T11:50:00Z', message: 'restarted ee-os-b.service: …', kind: 'workload.watchdog_restarted' } },
      ]),
    ).toEqual([
      {
        key: 'server:k1',
        kind: 'server',
        title: 'eigenEnterprise was restarted',
        detail: 'It stopped answering; ee restarted it. restarted ee-os-b.service: …',
        href: '/m/website/settings',
        at: '2026-12-04T11:50:00Z',
      },
    ])
  })
})
