import type { RecapFacts } from './types'
import { describe, expect, it } from 'vitest'
import { createRecapWriter, MAX_RECAP_CHARS, recapMessages } from './writer'

const FACTS: RecapFacts = {
  window: { from: '2026-12-02T07:00:00.000Z', to: '2026-12-03T07:00:00.000Z' },
  messages: { unread: 4, conversations: [{ title: '#general', unread: 4 }] },
  calls: null,
  tasks: { givenToYou: [{ title: 'Send offer', by: 'Ben' }], doneForYou: [], openForYou: 1 },
  drive: null,
  coworkers: null,
  today: { events: [] },
}

function fakeGateway(reply: unknown) {
  const calls: Array<Record<string, unknown>> = []
  return {
    calls,
    complete: async (input: Record<string, unknown>) => {
      calls.push(input)
      return reply
    },
  }
}

describe('recapMessages', () => {
  it('hands the model the facts as data and the language to write in; the model only writes', () => {
    const [system, user] = recapMessages({ name: 'Anna', locale: 'de', facts: FACTS })
    expect(system.role).toBe('system')
    expect(system.content).toMatch(/German/)
    expect(system.content).toMatch(/only the facts/i)
    expect(system.content).toMatch(/never (judge|evaluate)/i)
    expect(user.role).toBe('user')
    expect(JSON.parse(user.content)).toEqual({ name: 'Anna', facts: FACTS })
  })
})

describe('createRecapWriter', () => {
  it('one gateway call (task recap.daily, as the member), the trimmed text back', async () => {
    const gw = fakeGateway({ choices: [{ message: { content: '  Du hast 4 ungelesene Nachrichten in #general.  ' } }] })
    const write = createRecapWriter({ complete: gw.complete })
    const text = await write({ memberId: 'u-anna', name: 'Anna', locale: 'de', facts: FACTS })
    expect(text).toBe('Du hast 4 ungelesene Nachrichten in #general.')
    expect(gw.calls).toHaveLength(1)
    expect(gw.calls[0]).toMatchObject({ userId: 'u-anna', task: 'recap.daily', contentOrigin: 'memory' })
  })

  it('an empty reply fails loud', async () => {
    const write = createRecapWriter({ complete: fakeGateway({ choices: [{ message: { content: '   ' } }] }).complete })
    await expect(write({ memberId: 'u-anna', name: 'Anna', locale: 'en', facts: FACTS })).rejects.toThrow(/no recap/)
  })

  it('a reply longer than a short recap is refused, never cut', async () => {
    const long = 'x'.repeat(MAX_RECAP_CHARS + 1)
    const write = createRecapWriter({ complete: fakeGateway({ choices: [{ message: { content: long } }] }).complete })
    await expect(write({ memberId: 'u-anna', name: 'Anna', locale: 'en', facts: FACTS })).rejects.toThrow(/too long/)
  })
})
