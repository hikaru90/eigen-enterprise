import { describe, expect, it } from 'vitest'
import type { ChatMessage } from './llm-client'
import { hideSecrets, restoreAnswer, shieldMessages } from './secret-shield'

const user = (content: string): ChatMessage => ({ role: 'user', content })
const answer = (content: string) => ({ choices: [{ message: { content } }] })

describe('a call without tools', () => {
  it('sends numbered references and puts the values back into the answer', async () => {
    const shield = await shieldMessages({ userId: 'u1', messages: [user('password: abc123xyz'), user('again password: abc123xyz')] })
    expect(shield.sent.map((m) => m.content)).toEqual(['password: secret://password-1', 'again password: secret://password-1'])
    expect(restoreAnswer(answer('It is secret://password-1.'), shield.restore, false)).toEqual(answer('It is abc123xyz.'))
  })

  it('a JSON answer stays JSON when the value holds a quote', async () => {
    const shield = await shieldMessages({ userId: 'u1', messages: [user('password: ab"cd12!x')] })
    const body = restoreAnswer(answer('{"p":"secret://password-1"}'), shield.restore, true) as ReturnType<typeof answer>
    expect(JSON.parse(body.choices[0]!.message.content)).toEqual({ p: 'ab"cd12!x' })
  })

  it('streams the value whole although its reference comes in pieces', async () => {
    const shield = await shieldMessages({ userId: 'u1', messages: [user('password: abc123xyz')] })
    const shown: string[] = []
    const stream = shield.stream((d) => shown.push(d))
    for (const d of ['It is sec', 'ret://pass', 'word-', '1', ', and a secret', ' stays']) stream.push(d)
    stream.flush()
    expect(shown.join('')).toBe('It is abc123xyz, and a secret stays')
    expect(shown.some((d) => d.includes('secret://'))).toBe(false)
  })
})

describe('an agent’s call', () => {
  it('keeps the secrets of its person and explains the reference, in tool calls and results too', async () => {
    const seen: string[] = []
    const messages: ChatMessage[] = [
      user('password: abc123xyz'),
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'x', arguments: '{"password":"abc123xyz"}' } }] },
      { role: 'tool', content: 'done', tool_call_id: 'c1' },
    ]
    const shield = await shieldMessages({ userId: 'u1', messages, tools: [] }, async (userId, texts) => {
      seen.push(userId)
      return texts.map((t) => t.replaceAll('abc123xyz', 'secret://password-0123456789ab'))
    })
    expect(seen).toEqual(['u1'])
    expect(JSON.stringify(shield.sent)).not.toContain('abc123xyz')
    expect(shield.sent[0]!.content).toContain('kept sealed on this server')
    expect(shield.sent[1]!.tool_calls![0]!.function.arguments).toBe('{"password":"secret://password-0123456789ab"}')
    expect(shield.sent[2]!.content).toBe('done')
  })
})

it('hideSecrets hides in every text (embeddings, decisions)', () => {
  expect(hideSecrets(['password: abc123xyz', 'plain'])).toEqual(['password: secret://password-1', 'plain'])
})
