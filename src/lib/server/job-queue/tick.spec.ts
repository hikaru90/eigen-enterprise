import { beforeEach, describe, expect, it, vi } from 'vitest'

const { recoverMock, ensureMock, drainMock, snapshotMock, emailTickMock, pluginOnMock, shareTickMock, tracesTickMock, domainsTickMock, rhythmsTickMock, calendarTickMock, calendarSyncTickMock, patternsTickMock, brainIntakeTickMock, messagesBrainTickMock, brainWikiTickMock } = vi.hoisted(() => ({
  patternsTickMock: vi.fn(async () => {}),
  brainIntakeTickMock: vi.fn(async () => {}),
  brainWikiTickMock: vi.fn(async () => {}),
  calendarTickMock: vi.fn(async () => {}),
  calendarSyncTickMock: vi.fn(async () => {}),
  domainsTickMock: vi.fn(async () => {}),
  rhythmsTickMock: vi.fn(async () => {}),
  messagesBrainTickMock: vi.fn(async () => {}),
  shareTickMock: vi.fn(async () => {}),
  tracesTickMock: vi.fn(async () => {}),
  recoverMock: vi.fn(),
  ensureMock: vi.fn(),
  drainMock: vi.fn(),
  snapshotMock: vi.fn(),
  emailTickMock: vi.fn(),
  pluginOnMock: vi.fn(),
}))

vi.mock('./ensure-overnight', () => ({
  ensureOvernightJobsEnqueued: ensureMock,
}))
vi.mock('./drain', () => ({
  drainUserJobQueue: drainMock,
}))
vi.mock('./snapshot', () => ({
  loadJobQueueSnapshot: snapshotMock,
}))
vi.mock('./email-tick', () => ({
  tickEmailPlatform: emailTickMock,
}))
vi.mock('./domains-tick', () => ({
  tickManagedDomains: domainsTickMock,
}))
vi.mock('./contribute-share-tick', () => ({
  tickContributeShare: shareTickMock,
}))
vi.mock('./traces-tick', () => ({
  tickTraces: tracesTickMock,
}))
vi.mock('./connect-hub-tick', () => ({
  tickConnectHub: vi.fn(async () => {}),
}))
vi.mock('./calendar-reminders-tick', () => ({
  tickCalendarReminders: calendarTickMock,
}))
// AI co-workers (an official module) provide their rhythms' pass as their module tick from start().
vi.mock('./module-ticks', () => ({
  moduleTick: (id: string) =>
    id === 'coworkers' ? rhythmsTickMock : id === 'messages' ? messagesBrainTickMock : id === 'calendar' ? calendarSyncTickMock : null,
}))
vi.mock('./patterns-tick', () => ({
  tickPatterns: patternsTickMock,
}))
vi.mock('$lib/server/brain/intake/tick', () => ({
  tickBrainIntake: brainIntakeTickMock,
}))
vi.mock('$lib/server/brain/wiki/tick', () => ({
  tickBrainWiki: brainWikiTickMock,
}))
vi.mock('$lib/server/plugins/background', () => ({
  pluginOn: pluginOnMock,
}))
vi.mock('./recover-stale-running', () => ({
  recoverStaleRunningJobs: recoverMock,
}))

describe('tickGlobalJobQueue', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.clearAllMocks()
    recoverMock.mockResolvedValue(0)
    ensureMock.mockResolvedValue(0)
    emailTickMock.mockResolvedValue(undefined)
    pluginOnMock.mockResolvedValue(true)
    drainMock.mockResolvedValue({ claimed: 0, completed: 0, failed: 0 })
    snapshotMock.mockResolvedValue({
      pendingDue: 0,
      pendingFuture: 0,
      running: 0,
      failed: 0,
      oldestDuePendingAgeSec: null,
    })
  })

  it('clears ticking after a tick timeout so the next interval can run', async () => {
    let hangDrain = true
    drainMock.mockImplementation(() => {
      if (hangDrain) {
        return new Promise(() => {
          /* never resolves */
        })
      }
      return Promise.resolve({ claimed: 0, completed: 0, failed: 0 })
    })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const { tickGlobalJobQueue } = await import('./tick')

    await expect(tickGlobalJobQueue(50)).rejects.toThrow(/job-queue tick timeout/)
    hangDrain = false
    await expect(tickGlobalJobQueue(50)).resolves.toEqual({
      enqueued: 0,
      drain: { claimed: 0, completed: 0, failed: 0 },
    })

    expect(warnSpy).not.toHaveBeenCalledWith(
      '[job-queue] tick skipped — previous tick still running',
    )
    warnSpy.mockRestore()
  })

  // Owner, 2026-11-12: a switched-off plugin's background work skips.
  it('skips the overnight consolidation (Memory) and the email work (Email) while switched off; the drain still runs', async () => {
    pluginOnMock.mockImplementation(async (plugin: string) => plugin !== 'memory' && plugin !== 'email')
    const { tickGlobalJobQueue } = await import('./tick')
    await expect(tickGlobalJobQueue()).resolves.toEqual({ enqueued: 0, drain: { claimed: 0, completed: 0, failed: 0 } })
    expect(ensureMock).not.toHaveBeenCalled()
    expect(emailTickMock).not.toHaveBeenCalled()
    expect(domainsTickMock).not.toHaveBeenCalled()
    expect(drainMock).toHaveBeenCalledOnce()
    // Contribute is a system module: its sharing runs on every tick (its own switch is in Settings).
    expect(shareTickMock).toHaveBeenCalledOnce()
    // Product signals run on every tick too (their own switch is in Settings → Company).
    expect(tracesTickMock).toHaveBeenCalledOnce()
    // AI co-workers are core: their rhythms run on every tick, whatever plugins are off (C6).
    expect(rhythmsTickMock).toHaveBeenCalledOnce()
    // What's happening is core: its daily digest check runs on every tick (wish 75a4e570).
    expect(patternsTickMock).toHaveBeenCalledOnce()
    // The company brain's intake (plan/phase-brain-wiki.md W1) runs on every tick.
    expect(brainIntakeTickMock).toHaveBeenCalledOnce()
    // Messages' brain reconcile (its module tick) runs on every tick; it throttles itself.
    expect(messagesBrainTickMock).toHaveBeenCalledOnce()
    // The company wiki's compiler (W3) runs on every tick, after the intake.
    expect(brainWikiTickMock).toHaveBeenCalledOnce()
    expect(pluginOnMock).not.toHaveBeenCalledWith('coworkers', expect.anything())
    expect(pluginOnMock).toHaveBeenCalledWith('memory', 'overnight consolidation')
    expect(pluginOnMock).toHaveBeenCalledWith('email', 'email background work (DNS checks, scheduled sends, flows)')
  })

  it('runs both while the plugins are on', async () => {
    const { tickGlobalJobQueue } = await import('./tick')
    await tickGlobalJobQueue()
    expect(ensureMock).toHaveBeenCalledOnce()
    expect(emailTickMock).toHaveBeenCalledOnce()
    // Bought domains become mail domains with the email work (managed-domains DM5).
    expect(domainsTickMock).toHaveBeenCalledOnce()
  })

  // Live, 2026-12-03: brain passes took minutes inside the tick, so every other job waited.
  it('never waits for the company brain: a running pass holds no tick, and no second pass starts beside it', async () => {
    let finish: () => void = () => {}
    brainIntakeTickMock.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
    const { tickGlobalJobQueue } = await import('./tick')
    const { runningBrainPass } = await import('$lib/server/brain/lane')
    await tickGlobalJobQueue()
    await tickGlobalJobQueue()
    expect(drainMock).toHaveBeenCalledTimes(2)
    expect(brainIntakeTickMock).toHaveBeenCalledOnce()
    expect(brainWikiTickMock).not.toHaveBeenCalled()
    finish()
    await runningBrainPass()
    expect(brainWikiTickMock).toHaveBeenCalledOnce()
    await tickGlobalJobQueue()
    expect(brainIntakeTickMock).toHaveBeenCalledTimes(2)
  })

  it('sends calendar reminders and starts calendar sync while Calendar is on, never while it is off', async () => {
    const { tickGlobalJobQueue } = await import('./tick')
    await tickGlobalJobQueue()
    expect(calendarTickMock).toHaveBeenCalledOnce()
    expect(calendarSyncTickMock).toHaveBeenCalledOnce()
    expect(pluginOnMock).toHaveBeenCalledWith('calendar', 'calendar reminders and sync')
    pluginOnMock.mockImplementation(async (plugin: string) => plugin !== 'calendar')
    await tickGlobalJobQueue()
    expect(calendarTickMock).toHaveBeenCalledOnce()
    expect(calendarSyncTickMock).toHaveBeenCalledOnce()
  })
})
