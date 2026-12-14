import { describe, expect, it } from 'vitest'
import {
  INTERACTIONS_PRIVACY_OFF,
  interactionsPrivacy,
  maskInteractionPage,
  maskInteractionSummaries,
  visibleQueryAddresses,
} from './privacy'
import type { Interaction, InteractionSummary } from './types'

/** Privacy mode on the ledger's reads: exact ids and addresses of the hidden members, nothing guessed. */

const at = new Date('2026-12-14T09:00:00Z')

const item = (id: string, memberUserId: string | null, addresses: string[]): Interaction => ({
  id,
  sourceModule: 'email',
  sourceKind: 'mail',
  sourceId: id,
  occurredAt: at,
  direction: 'outbound',
  memberUserId,
  via: null,
  exchangeId: null,
  participants: addresses.map((address, n) => ({ address, role: n === 0 ? 'from' : 'to' })),
})

const summary = (address: string, members: string[]): InteractionSummary => ({
  address,
  lastInteractionAt: at,
  nextMeetingAt: null,
  last30Days: 3,
  last90Days: 3,
  inbound: 1,
  outbound: 2,
  internal: 0,
  meetings: 0,
  members: members.map((memberUserId) => ({ memberUserId, count: 1, lastAt: at })),
})

describe('interactions privacy', () => {
  const p = interactionsPrivacy(['ana'], ['Ana@Kindred.test', 'ana.private@home.test', 'not an address'])

  it('leaves out the hidden member’s interactions and drops their addresses from everyone else’s', () => {
    const page = {
      items: [
        item('a', 'ana', ['ana@kindred.test', 'bob@acme.test']),
        item('b', 'ben', ['ben@kindred.test', 'bob@acme.test', 'ana.private@home.test']),
        item('c', null, ['hello@kindred.test', 'bob@acme.test']),
      ],
      next: 'cursor',
    }
    expect(maskInteractionPage(p, page)).toEqual({
      items: [item('b', 'ben', ['ben@kindred.test', 'bob@acme.test']).participants, item('c', null, ['hello@kindred.test', 'bob@acme.test']).participants].map(
        (participants, n) => expect.objectContaining({ id: n === 0 ? 'b' : 'c', participants }),
      ),
      next: 'cursor',
    })
  })

  it('keeps the totals of a summary and drops the hidden member from who knows them; their own address is no summary', () => {
    expect(maskInteractionSummaries(p, [summary('bob@acme.test', ['ana', 'ben']), summary('ana@kindred.test', ['ben'])])).toEqual([
      { ...summary('bob@acme.test', ['ben']) },
    ])
  })

  it('asks the ledger only about addresses the reader may ask about (an unreadable one stays, for the ledger to refuse)', () => {
    expect(visibleQueryAddresses(p, ['Bob@Acme.test', 'ANA@kindred.test', 'nobody'])).toEqual(['Bob@Acme.test', 'nobody'])
  })

  it('no one hidden reads exactly as off', () => {
    expect(interactionsPrivacy([], [])).toBe(INTERACTIONS_PRIVACY_OFF)
    const page = { items: [item('a', 'ana', ['ana@kindred.test'])], next: null }
    expect(maskInteractionPage(INTERACTIONS_PRIVACY_OFF, page)).toEqual(page)
  })
})
