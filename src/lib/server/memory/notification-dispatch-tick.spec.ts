import { beforeEach, describe, expect, it, vi } from 'vitest'

const { remindersMock, summariesMock, pluginOnMock, alarmsMock } = vi.hoisted(() => ({
  alarmsMock: vi.fn(),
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

describe('tickNotificationDispatch', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    remindersMock.mockResolvedValue({ sent: 0, failed: 0 })
    summariesMock.mockResolvedValue({ sent: 0, failed: 0 })
    alarmsMock.mockResolvedValue({ sent: 0, failed: 0 })
    pluginOnMock.mockResolvedValue(true)
  })

  // Owner, 2026-11-12: a switched-off plugin's background work skips.
  it('sends no reminders or daily summaries while Memory is switched off', async () => {
    pluginOnMock.mockResolvedValue(false)
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')
    const none = { processed: 0, sent: 0, skipped: 0, failed: 0 }
    await expect(tickNotificationDispatch()).resolves.toEqual({ eventReminders: none, dailySummaries: none, reminderAlarms: none })
    expect(remindersMock).not.toHaveBeenCalled()
    expect(alarmsMock).not.toHaveBeenCalled()
    expect(summariesMock).not.toHaveBeenCalled()
    expect(pluginOnMock).toHaveBeenCalledWith('memory', 'event reminders and daily summaries')
  })

  it('runs the dispatchers (event reminders, daily summaries, reminder alarms) and returns results', async () => {
    remindersMock.mockResolvedValue({ sent: 1, failed: 0 })
    alarmsMock.mockResolvedValue({ sent: 2, failed: 0 })
    summariesMock.mockResolvedValue({ sent: 0, failed: 1 })
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { tickNotificationDispatch } = await import('./notification-dispatch-tick')
    const result = await tickNotificationDispatch()
    expect(result).toEqual({
      eventReminders: { sent: 1, failed: 0 },
      dailySummaries: { sent: 0, failed: 1 },
      reminderAlarms: { sent: 2, failed: 0 },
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
