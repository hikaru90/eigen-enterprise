import { describe, expect, it } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { calendarInvitesFor } from './calendar-source'

const ITEM = { key: 'calendar_invite:i1:x', kind: 'calendar_invite' as const, title: 'Invitation: Planning', detail: 'Wed · from Mara', href: '/', at: '2026-12-03T07:30:00.000Z' }

describe('calendarInvitesFor (the bell’s invitations)', () => {
  it('the invitations for the person, through the calendar.invites port', async () => {
    const asked: string[] = []
    const out = await calendarInvitesFor('u-anna', async () => ({
      itemsFor: async (id) => {
        asked.push(id)
        return [ITEM]
      },
    }))
    expect(out).toEqual([ITEM])
    expect(asked).toEqual(['u-anna'])
  })

  it('Calendar switched off or not loaded: no invitations', async () => {
    const out = await calendarInvitesFor('u-anna', async () => {
      throw new KernelError('port_unavailable', 'Port calendar.invites is not available')
    })
    expect(out).toEqual([])
  })

  it('any other failure is a failure', async () => {
    await expect(
      calendarInvitesFor('u-anna', async () => ({
        itemsFor: async () => {
          throw new Error('db down')
        },
      })),
    ).rejects.toThrow('db down')
  })
})
