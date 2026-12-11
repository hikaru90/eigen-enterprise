import { beforeEach, describe, expect, it } from 'vitest'
import { bindTestHost, bindTestPageHost } from 'eigen-sdk/official/test-kernel'
import { _seatRunsDeps, actions, load } from './+embed.server'

/**
 * The `coworkers.seat-runs` embed on a co-worker's seat profile (moved from the core's
 * settings/org/[id] with its specs): the run log (C6) for every member, "Would pick up" (C7) for
 * owner and admins, and its two forms.
 */

bindTestHost()
bindTestPageHost()

type Call = { user: string; tool: string; input: unknown }
let calls: Call[] = []
let role: string | null = 'member'

const counts = { claimed: 0, observed: 0, queued: 0, skipped_rate_limit: 0, skipped_daily_cap: 0, skipped_author_cap: 0, failed: 0 }
const pickupRow = {
  id: 'd1',
  kind: 'coworkers.event_mine',
  input: { conversationId: 'c-launch', threadRootId: 'm1', channel: 'launch', privateChannel: false, excerpt: 'Draft the post.', at: '2026-11-23T09:00:00.000Z' },
  jevChoice: 'yes',
  jevConfidence: 0.81,
  humanChoice: null,
  createdAt: '2026-11-23T09:00:01.000Z',
}

beforeEach(() => {
  calls = []
  role = 'member'
  _seatRunsDeps.role = async () => role
  _seatRunsDeps.run = (async (user: { id: string }, tool: string, input: unknown) => {
    calls.push({ user: user.id, tool, input })
    if (tool === 'coworkers.runs') return { runs: [{ id: 'run-1', triggerKind: 'rhythm', status: 'done' }] }
    if (tool === 'coworkers.event_subscriptions_get') {
      return { userId: 'cw1', kinds: [{ kind: 'channel_message', on: true }], lastHour: counts, lastDay: { ...counts, observed: 3, skipped_author_cap: 1 } }
    }
    if (tool === 'decisions.log') return { decisions: [pickupRow] }
    if (tool === 'decisions.kinds') return { kinds: [{ id: 'coworkers.event_mine', humanCompared: 4, humanAgreed: 3 }] }
    return {}
  }) as typeof _seatRunsDeps.run
})

const locals = { user: { id: 'me' } }
const loadEv = () => ({ locals, params: { id: 'cw1' }, parent: async () => ({}) }) as never
const ev = (form: Record<string, string>) =>
  ({ locals, params: {}, request: new Request('http://x/_embed/coworkers/seat-runs', { method: 'POST', body: new URLSearchParams(form) }) }) as never

describe('coworkers.seat-runs', () => {
  it('a member sees the run log (coworkers.runs, 30) and no "Would pick up"', async () => {
    const data = (await load(loadEv())) as Record<string, unknown>
    expect(calls).toEqual([{ user: 'me', tool: 'coworkers.runs', input: { user_id: 'cw1', limit: 30 } }])
    expect(data).toEqual({ coworkerId: 'cw1', runs: [{ id: 'run-1', triggerKind: 'rhythm', status: 'done' }], wouldPickUp: null })
  })

  it('owner and admins see "Would pick up" (C7): subscriptions, the shadow decisions about it, agreement', async () => {
    role = 'admin'
    const data = (await load(loadEv())) as Record<string, unknown>
    expect(calls.map((c) => c.tool)).toEqual(['coworkers.runs', 'coworkers.event_subscriptions_get', 'decisions.log', 'decisions.kinds'])
    expect(calls[2]!.input).toEqual({ kind: 'coworkers.event_mine', subject_user_id: 'cw1', limit: 20 })
    expect(data.wouldPickUp).toEqual({
      noticing: true,
      lastDay: { ...counts, observed: 3, skipped_author_cap: 1 },
      agreement: { agreed: 3, compared: 4 },
      items: [
        {
          id: 'd1',
          at: '2026-11-23T09:00:00.000Z',
          channel: 'launch',
          privateChannel: false,
          excerpt: 'Draft the post.',
          threadUrl: '/messages?c=c-launch&t=m1',
          jevChoice: 'yes',
          jevConfidence: 0.81,
          humanChoice: null,
        },
      ],
    })
  })

  it('?/eventSubscriptions → coworkers.event_subscriptions_set with the checked kinds; ?/labelDecision → decisions.label', async () => {
    const on = await actions.eventSubscriptions(ev({ user_id: 'cw1', event_kinds: 'channel_message' }))
    const off = await actions.eventSubscriptions(ev({ user_id: 'cw1' }))
    const label = await actions.labelDecision(ev({ user_id: 'cw1', decision_id: 'd1', choice: 'no' }))
    expect(calls).toEqual([
      expect.objectContaining({ user: 'me', tool: 'coworkers.event_subscriptions_set', input: { user_id: 'cw1', event_kinds: ['channel_message'] } }),
      expect.objectContaining({ tool: 'coworkers.event_subscriptions_set', input: { user_id: 'cw1', event_kinds: [] } }),
      expect.objectContaining({ tool: 'decisions.label', input: { decision_id: 'd1', choice: 'no' } }),
    ])
    expect(on).toEqual({ action: 'eventSubscriptions', ok: true, userId: 'cw1' })
    expect(off).toEqual({ action: 'eventSubscriptions', ok: true, userId: 'cw1' })
    expect(label).toEqual({ action: 'labelDecision', ok: true, userId: 'cw1' })
  })

  it('signed out → /login', async () => {
    await expect(load({ locals: { user: null }, params: { id: 'cw1' } } as never)).rejects.toMatchObject({ status: 302 })
  })
})
