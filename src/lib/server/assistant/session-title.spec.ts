import { describe, expect, it, vi } from 'vitest'
import { writeSessionTitle } from './session-title'

const reply = (content: string) => ({ choices: [{ message: { content } }] })

describe('writeSessionTitle (wish 7cab338c: a chat is named after what it holds)', () => {
  it('asks the gateway for a title from the first exchange and stores the text', async () => {
    const complete = vi.fn().mockResolvedValue(reply('  "Q3 invoice follow-up for Acme"\n'))
    const store = vi.fn().mockResolvedValue(undefined)
    await writeSessionTitle(
      {
        userId: 'u1',
        sessionId: 's1',
        message: 'Did Acme pay?',
        reply: 'Not yet — reminder sent.',
      },
      { complete, store },
    )
    const call = complete.mock.calls[0]![0]
    expect(call.task).toBe('assistant.session_title')
    expect(call.userId).toBe('u1')
    expect(JSON.stringify(call.messages)).toContain('Did Acme pay?')
    expect(JSON.stringify(call.messages)).toContain('Not yet — reminder sent.')
    expect(store).toHaveBeenCalledWith('s1', 'Q3 invoice follow-up for Acme')
  })

  it('cuts a long title to 120 characters (the rename limit)', async () => {
    const complete = vi.fn().mockResolvedValue(reply('x'.repeat(300)))
    const store = vi.fn().mockResolvedValue(undefined)
    await writeSessionTitle(
      { userId: 'u', sessionId: 's', message: 'm', reply: 'r' },
      { complete, store },
    )
    expect(store.mock.calls[0]![1]).toHaveLength(120)
  })

  it('fails loud on an empty title and stores nothing', async () => {
    const complete = vi.fn().mockResolvedValue(reply('   '))
    const store = vi.fn()
    await expect(
      writeSessionTitle(
        { userId: 'u', sessionId: 's', message: 'm', reply: 'r' },
        { complete, store },
      ),
    ).rejects.toThrow(/empty/)
    expect(store).not.toHaveBeenCalled()
  })
})
