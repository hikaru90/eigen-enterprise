import { describe, expect, it } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { recapInboxFor } from './recap-source'

const ITEM = { key: 'recap:r1', kind: 'recap' as const, title: 'Your daily recap', detail: 'You have 2 unread messages.', href: '/?section=recap', at: '2026-12-03T07:30:00.000Z' }

describe('recapInboxFor (the bell’s recap source)', () => {
  it('the recap’s items for the person, through the recap.inbox port', async () => {
    const asked: string[] = []
    const out = await recapInboxFor('u-anna', async () => ({
      itemsFor: async (id) => {
        asked.push(id)
        return [ITEM]
      },
    }))
    expect(out).toEqual([ITEM])
    expect(asked).toEqual(['u-anna'])
  })

  it('recap switched off or not loaded: no recap item', async () => {
    const out = await recapInboxFor('u-anna', async () => {
      throw new KernelError('port_unavailable', 'Port recap.inbox is not available')
    })
    expect(out).toEqual([])
  })

  it('any other failure is a failure', async () => {
    await expect(
      recapInboxFor('u-anna', async () => ({
        itemsFor: async () => {
          throw new Error('db down')
        },
      })),
    ).rejects.toThrow('db down')
  })
})
