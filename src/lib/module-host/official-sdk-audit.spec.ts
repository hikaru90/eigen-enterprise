import { describe, expect, it } from 'vitest'
import { InMemoryEventSink } from '$lib/kernel/events'
import { officialSdkAudit } from './official-sdk'

/**
 * `ctx.audit` (contracts/sdk/official/audit.ts) refuses an event outside the catalog, after the module
 * has already saved its change. Calendar emitted these three without publishing them, so accepting an
 * event a colleague invited you to, moving one with a call and deleting one with a call ended in a 500.
 */
describe('officialSdkAudit', () => {
  it.each(['calendar.event_responded', 'calendar.call_moved', 'calendar.call_cancelled'])('takes %s from Calendar', async (type) => {
    const eventSink = new InMemoryEventSink()
    await officialSdkAudit({ eventSink }).emit('calendar', { type, principalId: 'ben', payload: { id: 'e1' } })
    expect(eventSink.events).toEqual([expect.objectContaining({ type, principalId: 'ben', source: 'urn:eigenenterprise:module:calendar' })])
  })

  it('refuses an event no module publishes', async () => {
    const eventSink = new InMemoryEventSink()
    await expect(officialSdkAudit({ eventSink }).emit('calendar', { type: 'calendar.unheard_of', principalId: 'ben', payload: null })).rejects.toThrow(/not a core event type/)
    expect(eventSink.events).toEqual([])
  })
})
