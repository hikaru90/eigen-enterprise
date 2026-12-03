import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatchReminderAlarms, type ReminderAlarmDeps } from './alarm'
import { memoryReminderStore } from './memory-store'
import { createReminder, snoozeReminder, completeReminder } from './service'

// Contribute a9c7441f: reminders became due but nothing ever alarmed the person.
const ONY = 'user-ony'

describe('reminder alarms', () => {
  let now: Date
  let deps: ReminderAlarmDeps & { store: ReturnType<typeof memoryReminderStore> }
  let push: ReturnType<typeof vi.fn>
  let device: boolean

  beforeEach(() => {
    // Saturday 2026-11-21 12:00 UTC; the reminder is Mondays 09:00 Berlin (08:00 UTC).
    now = new Date('2026-11-21T12:00:00Z')
    device = true
    push = vi.fn(async () => {})
    let n = 0
    deps = {
      store: memoryReminderStore(),
      timeZoneOf: async () => 'Europe/Berlin',
      now: () => now,
      newId: () => `rem-${++n}`,
      clearAlarm: async () => {},
      usersWithActiveReminders: async () => [ONY],
      hasPushDevice: async () => device,
      push,
    }
  })

  const create = () => createReminder(deps, { userId: ONY, via: 'person' }, { title: 'LinkedIn posts', note: 'Prepare', weekdays: ['MO'], time: '09:00' })

  it('pushes once when an occurrence falls due, not before and not again', async () => {
    await create()
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ processed: 0, sent: 0 })
    now = new Date('2026-11-23T08:00:30Z')
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ processed: 1, sent: 1 })
    expect(push).toHaveBeenCalledWith(ONY, { title: 'LinkedIn posts', body: 'Prepare', url: '/m/memory/reminders', tag: 'reminder-rem-1' })
    now = new Date('2026-11-23T08:05:00Z')
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ processed: 0, sent: 0 })
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('alarms again when the next occurrence falls due while the first is still open', async () => {
    await create()
    now = new Date('2026-11-23T08:01:00Z')
    await dispatchReminderAlarms(deps)
    now = new Date('2026-11-30T08:01:00Z')
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ sent: 1 })
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('stays quiet while snoozed and alarms again when the snooze ends', async () => {
    await create()
    now = new Date('2026-11-23T08:01:00Z')
    await dispatchReminderAlarms(deps)
    await snoozeReminder(deps, ONY, 'rem-1', { minutes: 30 })
    now = new Date('2026-11-23T08:20:00Z')
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ sent: 0 })
    now = new Date('2026-11-23T08:32:00Z')
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ sent: 1 })
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('sends nothing for a ticked-off occurrence', async () => {
    await create()
    now = new Date('2026-11-23T08:01:00Z')
    await completeReminder(deps, ONY, 'rem-1')
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ processed: 0 })
    expect(push).not.toHaveBeenCalled()
  })

  it('without a device: nothing is pushed, the inbox carries it, and it is not retried', async () => {
    device = false
    await create()
    now = new Date('2026-11-23T08:01:00Z')
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ processed: 1, skipped: 1, sent: 0 })
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ processed: 0 })
    expect(push).not.toHaveBeenCalled()
  })

  it('a failed push is counted, logged and retried on the next tick', async () => {
    await create()
    now = new Date('2026-11-23T08:01:00Z')
    push.mockRejectedValueOnce(new Error('gone'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ failed: 1, sent: 0 })
    expect(await dispatchReminderAlarms(deps)).toMatchObject({ sent: 1 })
    err.mockRestore()
  })
})
