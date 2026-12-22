import { modelsForSlot, type OwnModel } from '$lib/ai/own-models'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatDecisionAnswer, chatDecisionBody, postModelRequest, resetLearnedParams } from './own-endpoint'

const URL_ = 'https://ai.example/v1/chat/completions'
const refused = (param: string) => new Response(JSON.stringify({ error: { param } }), { status: 400 })
const ok = () => new Response('{}', { status: 200 })
const sent = (mock: ReturnType<typeof vi.fn>, n: number) => JSON.parse((mock.mock.calls[n][1] as { body: string }).body) as Record<string, unknown>

beforeEach(() => resetLearnedParams())
afterEach(() => vi.unstubAllGlobals())

describe('postModelRequest: a provider names the parameter its model refuses', () => {
  it('renames or leaves it out, and remembers it for the model', async () => {
    const mock = vi.fn().mockResolvedValueOnce(refused('max_tokens')).mockResolvedValueOnce(refused('temperature')).mockImplementation(async () => ok())
    vi.stubGlobal('fetch', mock)
    const body = { model: 'gpt-5', max_tokens: 10, temperature: 0 }
    expect((await postModelRequest(URL_, {}, body, true)).status).toBe(200)
    expect(sent(mock, 2)).toEqual({ model: 'gpt-5', max_completion_tokens: 10 })
    await postModelRequest(URL_, {}, body, true)
    expect(mock).toHaveBeenCalledTimes(4)
    expect(sent(mock, 3)).toEqual({ model: 'gpt-5', max_completion_tokens: 10 })
  })

  it('any other refusal is returned as it is, and eigenInference is never adapted', async () => {
    const mock = vi.fn(async () => refused('messages'))
    vi.stubGlobal('fetch', mock)
    expect((await postModelRequest(URL_, {}, { model: 'm', messages: [] }, true)).status).toBe(400)
    mock.mockImplementation(async () => refused('max_tokens'))
    expect((await postModelRequest(URL_, {}, { model: 'm', max_tokens: 1 }, false)).status).toBe(400)
    expect(mock).toHaveBeenCalledTimes(2)
  })

  it('an embedding model of fixed size is asked once without dimensions', async () => {
    const mock = vi.fn().mockResolvedValueOnce(new Response('no dimensions', { status: 422 })).mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', mock)
    expect((await postModelRequest(URL_, {}, { model: 'e', dimensions: 1536, input: 'x' }, true)).status).toBe(200)
    expect(sent(mock, 1)).toEqual({ model: 'e', input: 'x' })
  })
})

describe('a chat model answers a closed-set question', () => {
  it('may only answer with the choices, and its probabilities add up to 1', () => {
    const body = chatDecisionBody('gpt-5', 'text', { q: { instructions: 'Is it?', criteria: { yes: 'it is', no: 'it is not' } } as never })
    expect(JSON.stringify(body.response_format)).toContain('"enum":["yes","no"]')
    const content = JSON.stringify({ q: { choice: 'yes', probabilities: { yes: 3, no: 1 } } })
    expect(chatDecisionAnswer({ model: 'gpt-5', choices: [{ message: { content } }] }, 'gpt-5')).toMatchObject({
      answers: { q: { choice: 'yes', probabilities: { yes: 0.75, no: 0.25 }, confidence: 0.75 } },
    })
    expect(chatDecisionAnswer({ choices: [{ message: { content: 'yes' } }] }, 'gpt-5')).toBeNull()
  })
})

describe('modelsForSlot', () => {
  const model = (id: string, kinds: OwnModel['kinds'], chat = true): OwnModel => ({ id, kinds, voices: [], chat })
  const models = [model('c', ['chat']), model('d', ['decision'], false), model('s', ['stt'], false), model('?', null), model('own-api', null, false)]
  it("follows the provider's own categories and offers what it does not categorise everywhere", () => {
    expect(modelsForSlot(models, 'chat').map((o) => o.id)).toEqual(['c', '?'])
    expect(modelsForSlot(models, 'stt').map((o) => o.id)).toEqual(['s', '?', 'own-api'])
    expect(modelsForSlot(models, 'decision').map((o) => o.id)).toEqual(['d', '?', 'own-api', 'c'])
  })
})
