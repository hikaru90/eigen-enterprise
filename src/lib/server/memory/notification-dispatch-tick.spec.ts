import { beforeEach, describe, expect, it, vi } from 'vitest'

const { remindersMock, summariesMock, pluginOnMock, alarmsMock, followUpsMock, overdueMock } = vi.hoisted(() => ({
  alarmsMock: vi.fn(),
  followUpsMock: vi.fn(),
  overdueMock: vi.fn(),
  remindersMock: vi.fn(),
  summariesMock: vi.fn(),
  pluginOnMock: vi.fn(),
}))

vi.mock('$lib/server/plugins/background', () => ({ pluginOn: pluginOnMock }))

vi.mock('$lib/server/memory/event-reminder-dispatch', () => ({
  dispatchDueEventReminders: remindersMock,
}))

vi.mock('$lib/server/memory/daily-summary-dispatch', () => ({
  dispatchDueDailySummaries: summariesMock,
}))

vi.mock('$lib/server/memory/reminders/alarm', () => ({
  liveReminderAlarmDeps: async () => ({}),
  dispatchReminderAlarms: alarmsMock,
}))

vi.mock('$lib/server/memory/assigned-tasks/overdue', () => ({ liveOverdueTaskDeps: async () => ({}), announceOverdueTasks: overdueMock }))
vi.mock('$lib/server/assistant/follow-ups', () => ({ dispatchDueFollowUps: followUpsMock }))
vi.mock('$lib/server/assistant/follow-ups-live', () => ({ liveFollowUpDispatchDeps: async () => ({}) }))

const NO_FOLLOW_UPS = { processed: 0, delivered: 0, failed: 0 }

describe('tickNotificationDispatch', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    remindersMock.mockResolvedValue({ sent: 0, failed: 0 })
    summariesMock.mockResolvedValue({ sent: 0, failed: 0 })
    alarmsMock.mockResolvedValue({ sent: 0, failed: 0 })
    followUpsMock.mockResolvedValue(NO_FOLLOW_UPS)
    overdueMock.mockResolvedValue(0)
    pluginOnMock.mockResolvedValue(true)
  })

  it('runs the assistant’s due follow-ups (wish 8ec921d9) — also while Memory is switched off', async () => {
    pluginOnMock.mockImplementation(async (id: string) => id === 'assistant')
    followUpsMock.mockResolvedValue({ processed: 1, delivered: 1, failed: 0 })
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')
    const result = await tickNotificationDispatch()
    expect(result?.followUps).toEqual({ processed: 1, delivered: 1, failed: 0 })
    expect(pluginOnMock).toHaveBeenCalledWith('assistant', 'assistant follow-ups')
    expect(remindersMock).not.toHaveBeenCalled()
  })

  it('no follow-ups run while the Assistant is switched off', async () => {
    pluginOnMock.mockImplementation(async (id: string) => id === 'memory')
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')
    const result = await tickNotificationDispatch()
    expect(followUpsMock).not.toHaveBeenCalled()
    expect(result?.followUps).toEqual(NO_FOLLOW_UPS)
  })

  // Owner, 2026-11-12: a switched-off plugin's background work skips.
  it('sends no reminders or daily summaries while Memory is switched off', async () => {
    pluginOnMock.mockResolvedValue(false)
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')
    const none = { processed: 0, sent: 0, skipped: 0, failed: 0 }
    await expect(tickNotificationDispatch()).resolves.toEqual({ eventReminders: none, dailySummaries: none, reminderAlarms: none, overdueTasks: 0, followUps: NO_FOLLOW_UPS })
    expect(remindersMock).not.toHaveBeenCalled()
    expect(alarmsMock).not.toHaveBeenCalled()
    expect(overdueMock).not.toHaveBeenCalled()
    expect(summariesMock).not.toHaveBeenCalled()
    expect(pluginOnMock).toHaveBeenCalledWith('memory', 'event reminders and daily summaries')
  })

  it('runs the dispatchers (event reminders, daily summaries, reminder alarms) and returns results', async () => {
    remindersMock.mockResolvedValue({ sent: 1, failed: 0 })
    alarmsMock.mockResolvedValue({ sent: 2, failed: 0 })
    overdueMock.mockResolvedValue(3)
    summariesMock.mockResolvedValue({ sent: 0, failed: 1 })
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')
    const result = await tickNotificationDispatch()
    expect(result).toEqual({
      eventReminders: { sent: 1, failed: 0 },
      dailySummaries: { sent: 0, failed: 1 },
      reminderAlarms: { sent: 2, failed: 0 },
      overdueTasks: 3,
      followUps: NO_FOLLOW_UPS,
    })
    expect(infoSpy).toHaveBeenCalledWith(
      '[notification-dispatch] tick',
      expect.objectContaining({ eventReminders: { sent: 1, failed: 0 } }),
    )
    infoSpy.mockRestore()
  })

  it('clears ticking after a tick timeout so the next interval can run', async () => {
    remindersMock.mockImplementation(
      () =>
        new Promise(() => {
          /* never resolves */
        }),
    )
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')

    await expect(tickNotificationDispatch(50)).rejects.toThrow(/notification-dispatch tick timeout/)

    remindersMock.mockResolvedValue({ sent: 0, failed: 0 })
    await expect(tickNotificationDispatch(50)).resolves.not.toBeNull()

    expect(warnSpy).not.toHaveBeenCalledWith(
      '[notification-dispatch] tick skipped — previous tick still running',
    )
    warnSpy.mockRestore()
  })

  it('skips overlapping ticks', async () => {
    let resolveReminders!: (v: { sent: number; failed: number }) => void
    remindersMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveReminders = resolve
        }),
    )
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')
    const first = tickNotificationDispatch()
    const second = await tickNotificationDispatch()
    expect(second).toBeNull()
    expect(warnSpy).toHaveBeenCalledWith(
      '[notification-dispatch] tick skipped — previous tick still running',
    )
    resolveReminders({ sent: 0, failed: 0 })
    await first
    warnSpy.mockRestore()
  })
})
