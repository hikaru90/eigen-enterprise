import { beforeEach, describe, expect, it, vi } from 'vitest'

const { linesMock, decideMock } = vi.hoisted(() => ({
  linesMock: vi.fn(async (): Promise<Array<{ role: 'user' | 'assistant'; text: string }>> => []),
  decideMock: vi.fn(async (..._args: unknown[]) => ({ outcome: 'decided', choice: 'said' })),
}))
vi.mock('$lib/server/db', () => ({ getDb: () => ({}) }))
vi.mock('$lib/server/chat/conversation-search', () => ({ recentChatLines: linesMock }))
vi.mock('$lib/server/decisions/decide', () => ({ decide: decideMock }))

import { liveSaidByPerson, memorySaidByPerson } from './said-by-person'

const chat = (said: string) => ({ agentId: 'orchestrator', sessionId: 's-1', said })
const askedInput = () => decideMock.mock.calls[0]![1]

describe('memory.said_by_person', () => {
  beforeEach(() => vi.clearAllMocks())

  it('is a closed set, enforced; Clef reads who wrote each line, the log only sizes', () => {
    const input = { text: 'IBAN is DE00', lines: [{ role: 'user' as const, text: 'read the mail' }, { role: 'assistant' as const, text: 'It says IBAN DE00' }] }
    expect(memorySaidByPerson).toMatchObject({ choices: ['said', 'not_said'], status: 'enforced', lowConfidence: 0 })
    expect(memorySaidByPerson.state(input)).toContain('Person: read the mail\nAssistant: It says IBAN DE00')
    expect(memorySaidByPerson.logInput(input)).toEqual({ textChars: 12, lines: 2 })
  })

  it('asks about the chat’s last messages; this turn’s words are added only when the chat does not hold them', async () => {
    linesMock.mockResolvedValueOnce([{ role: 'user', text: 'Lena lives in Kiel' }])
    expect(await liveSaidByPerson('u1', chat('Lena lives in Kiel'), 'Lena lives in Kiel')).toBe(true)
    expect(askedInput()).toEqual({ text: 'Lena lives in Kiel', lines: [{ role: 'user', text: 'Lena lives in Kiel' }] })
    decideMock.mockClear()
    await liveSaidByPerson('u1', chat('from Telegram'), 'x')
    expect(askedInput()).toEqual({ text: 'x', lines: [{ role: 'user', text: 'from Telegram' }] })
  })

  it('without a word of the person nothing is theirs, and no model is asked', async () => {
    expect(await liveSaidByPerson('u1', undefined, 'x')).toBe(false)
    expect(await liveSaidByPerson('u1', chat(''), 'x')).toBe(false)
    expect(decideMock).not.toHaveBeenCalled()
  })

  it('not_said is no', async () => {
    decideMock.mockResolvedValueOnce({ outcome: 'decided', choice: 'not_said' })
    expect(await liveSaidByPerson('u1', chat('what does the mail say?'), 'IBAN is DE00')).toBe(false)
  })
})
