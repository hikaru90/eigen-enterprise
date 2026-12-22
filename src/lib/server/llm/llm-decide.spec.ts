import { BYOK_ACTIVITY_PROVIDER } from '$lib/server/activity/gateway-providers'
import { getCurrentTraceGroupId, runWithTrace } from '$lib/server/activity/trace-context'
import type { OwnModel } from '$lib/ai/own-models'
import type { SlotTarget } from './slots'
import { describe, expect, it, vi } from 'vitest'
import { mockOpperDecision } from '../../../../scripts/mock-gateway-opper.mjs'
import { LlmHttpError, LlmNotConfiguredError, LlmTimeoutError } from './errors'
import { DECISION_TIMEOUT_BASE_MS, DECISION_TIMEOUT_MAX_MS, DecisionOutOfSetError, decisionTimeoutMs, llmDecide, ownDecisionApi, type LlmDecideDeps } from './llm-decide'
import { ModelNotInPoolError } from './model-pool'

// The company's own key with Opper's decision model: the call takes Opper's shape
// (<base>/v1/systemone, cost in x-opper-cost), as eigenInference does (see the Opper block below).
// The other shapes a company's own provider is asked in have their own block.
const target = (over: Partial<SlotTarget> = {}): SlotTarget => ({
  slot: 'decision',
  source: 'byok',
  model: 'ovhcloud/clef-flash',
  pool: 'opper',
  route: 'ovhcloud/clef-flash',
  config: {
    provider: 'endpoint',
    baseUrl: 'https://inference.example/v3/compat',
    apiKey: 'sk-secret-key',
    ruleChat: null,
    ruleEmbedding: null,
    modelChat: null,
    modelEmbedding: null,
  },
  ...over,
})

/** The mock gateway's Opper decision endpoint behind a fetch stub: the same contract as Opper's. */
function mockFetch(): typeof fetch {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const { status, headers, body } = mockOpperDecision(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
  }) as unknown as typeof fetch
}

function deps(over: Partial<LlmDecideDeps> = {}): LlmDecideDeps & { logged: unknown[] } {
  const logged: unknown[] = []
  return {
    logged,
    resolve: async () => target(),
    capCheck: async () => {},
    fetch: mockFetch(),
    logCall: async (userId, entry) => {
      logged.push({ userId, ...entry })
    },
    now: () => Date.now(),
    decisionApi: async () => 'opper',
    ...over,
  }
}

const questions = {
  mine: { instructions: 'Is this mail mine to act on?', criteria: { yes: 'It asks for finance work.', no: 'It does not.' } },
}

describe('llmDecide', () => {
  it('asks several questions in one call, returns each answer, and logs one cost row on the acting user', async () => {
    const d = deps()
    const out = await llmDecide(
      {
        userId: 'user-7',
        state: 'Invoice #44 has the wrong VAT [mock-decide:urgency=high@0.8]',
        questions: { ...questions, urgency: { instructions: 'How urgent?', criteria: { low: 'No deadline', high: 'This week' } } },
        task: 'decisions.judge',
        kindId: 'coworkers.event_mine',
      },
      d,
    )
    expect(out.model).toBe('ovhcloud/clef-flash')
    expect(out.answers.mine).toEqual({ choice: 'yes', confidence: 1, distribution: { yes: 1, no: 0 } })
    expect(out.answers.urgency).toMatchObject({ choice: 'high', confidence: 0.8 })
    expect(out.costUsd).toBeCloseTo(0.000014)
    expect(d.fetch).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(d.fetch).mock.calls[0]!
    expect(url).toBe('https://inference.example/v3/compat/v1/systemone')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'ovhcloud/clef-flash',
      questions: { mine: { type: 'choice', criteria: questions.mine.criteria } },
    })
    expect(d.logged).toEqual([
      expect.objectContaining({
        userId: 'user-7',
        provider: BYOK_ACTIVITY_PROVIDER,
        gatewayHost: 'inference.example',
        baseCostUsd: 0.000014,
        operation: 'llm.decide.success(attempt=1,model=ovhcloud/clef-flash)',
        attempt: 1,
        outcome: 'ok',
      }),
    ])
  })

  it('runs in its own trace when no run started one, and inside the caller\'s trace when one did', async () => {
    const seen: Array<string | undefined> = []
    const d = deps({ logCall: async () => void seen.push(getCurrentTraceGroupId()) })
    await llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, d)
    await runWithTrace('11111111-1111-4111-8111-111111111111', () =>
      llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, d),
    )
    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(seen[1]).toBe('11111111-1111-4111-8111-111111111111')
  })

  it('never logs the state (it may be a private mail) or the key: the cost row names the kind and the count only', async () => {
    const d = deps()
    await llmDecide({ userId: 'u', state: 'PRIVATE BODY', questions, task: 'decisions.judge', kindId: 'k.id' }, d)
    const row = JSON.stringify(d.logged)
    expect(row).not.toContain('PRIVATE BODY')
    expect(row).not.toContain('sk-secret-key')
    expect(row).toContain('decide:k.id questions=1')
  })

  it('fails loud when the decision model answers outside the closed set (no repair, no remap) and logs the call', async () => {
    const d = deps()
    const err = await llmDecide({ userId: 'u', state: '[mock-decide:mine=perhaps@0.9]', questions, task: 'decisions.judge', kindId: 'k' }, d).catch((e) => e)
    expect(err).toBeInstanceOf(DecisionOutOfSetError)
    expect(err.message).toContain('perhaps')
    expect(d.fetch).toHaveBeenCalledTimes(1)
    expect(d.logged).toEqual([expect.objectContaining({ operation: expect.stringContaining('llm.decide.error') })])
  })

  it('fails loud without a decision model (a provider outside the pool namespace)', async () => {
    const d = deps({ resolve: async () => target({ model: null }) })
    await expect(llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, d)).rejects.toBeInstanceOf(LlmNotConfiguredError)
    expect(d.fetch).not.toHaveBeenCalled()
  })

  it('passes slot errors through (no key: LlmNotConfiguredError; a stored model outside the pool)', async () => {
    const none = deps({ resolve: async () => Promise.reject(new LlmNotConfiguredError('no key')) })
    await expect(llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, none)).rejects.toBeInstanceOf(LlmNotConfiguredError)
    const off = deps({ resolve: async () => Promise.reject(new ModelNotInPoolError('decision', 'x/y')) })
    await expect(llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, off)).rejects.toBeInstanceOf(ModelNotInPoolError)
  })

  it('refuses a question with fewer than two choices, and a call with no question, before any request', async () => {
    const d = deps()
    await expect(
      llmDecide({ userId: 'u', state: 's', questions: { q: { instructions: 'x', criteria: { only: 'o' } } }, task: 'decisions.judge', kindId: 'k' }, d),
    ).rejects.toThrow(/at least two choices/)
    await expect(llmDecide({ userId: 'u', state: 's', questions: {}, task: 'decisions.judge', kindId: 'k' }, d)).rejects.toThrow(/at least one question/)
    expect(d.fetch).not.toHaveBeenCalled()
  })

  it('checks the daily cap before the call', async () => {
    const d = deps({ capCheck: async () => Promise.reject(new Error('over the cap')) })
    await expect(llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, d)).rejects.toThrow('over the cap')
    expect(d.fetch).not.toHaveBeenCalled()
  })

  it('a refusal (4xx) is not retried; a 5xx is retried up to three attempts, each logged', async () => {
    const refused = deps({
      fetch: vi.fn(async () => new Response(JSON.stringify({ error: { message: 'bad question' } }), { status: 400 })) as unknown as typeof fetch,
    })
    const err = await llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, refused).catch((e) => e)
    expect(err).toBeInstanceOf(LlmHttpError)
    expect(err.status).toBe(400)
    expect(refused.fetch).toHaveBeenCalledTimes(1)

    const down = deps({
      fetch: vi.fn(async () => new Response('upstream', { status: 502 })) as unknown as typeof fetch,
    })
    await expect(llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, down)).rejects.toBeInstanceOf(LlmHttpError)
    expect(down.fetch).toHaveBeenCalledTimes(3)
    expect(down.logged).toHaveLength(3)
  })
})

describe('llmDecide timeouts (wish 9c014cdd)', () => {
  /** A fetch that never answers until its signal aborts, then rejects with the signal's reason. */
  const hangingFetch = () =>
    vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    ) as unknown as typeof fetch

  it('the time scales with the number of questions, from the base up to a cap', () => {
    expect(decisionTimeoutMs(1)).toBe(DECISION_TIMEOUT_BASE_MS)
    expect(decisionTimeoutMs(5)).toBeGreaterThan(decisionTimeoutMs(1))
    expect(decisionTimeoutMs(1000)).toBe(DECISION_TIMEOUT_MAX_MS)
  })

  it('a timeout rejects with a typed LlmTimeoutError, is logged once and is not retried', async () => {
    vi.useFakeTimers()
    try {
      const d = deps({ fetch: hangingFetch() })
      const pending = llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, d).catch((e) => e)
      await vi.advanceTimersByTimeAsync(DECISION_TIMEOUT_BASE_MS + 1)
      const err = await pending
      expect(err).toBeInstanceOf(LlmTimeoutError)
      expect(err.timeoutMs).toBe(DECISION_TIMEOUT_BASE_MS)
      expect(d.fetch).toHaveBeenCalledTimes(1)
      expect(d.logged).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a request with many questions gets more time before it times out', async () => {
    vi.useFakeTimers()
    try {
      const many = Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`q${n}`, questions.mine]))
      const d = deps({ fetch: hangingFetch() })
      let settled = false
      const pending = llmDecide({ userId: 'u', state: 's', questions: many, task: 'decisions.judge', kindId: 'k' }, d)
        .catch((e) => e)
        .finally(() => {
          settled = true
        })
      await vi.advanceTimersByTimeAsync(DECISION_TIMEOUT_BASE_MS + 1)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(decisionTimeoutMs(6))
      expect(await pending).toBeInstanceOf(LlmTimeoutError)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("llmDecide on the company's own provider (owner, 2026-12-22: any model of it decides)", () => {
  const own = (route: string, baseUrl = 'https://gateway.example/v1') =>
    target({ model: route, route, pool: 'endpoint', config: { ...target().config, baseUrl } })
  const listed = (rows: OwnModel[]) => async () => rows
  const row = (id: string, kinds: OwnModel['kinds'], chat: boolean): OwnModel => ({ id, kinds, voices: [], chat })

  it('asks a listed decision model on the Decisions API, any other model as a chat model', async () => {
    const list = listed([row('clef', ['decision'], false), row('gpt-5', ['chat'], true)])
    expect(await ownDecisionApi(own('clef'), list)).toBe('decisions')
    expect(await ownDecisionApi(own('gpt-5'), list)).toBe('chat')
    expect(await ownDecisionApi(own('typed-by-hand'), list)).toBe('chat')
  })

  it("at Opper's address its decision models take Opper's shape, its chat models the chat one", async () => {
    const opper = 'https://api.opper.ai/v3/compat'
    const list = listed([row('ovhcloud/clef-flash', null, false), row('other/decider', null, false), row('mistral/large', null, true)])
    expect(await ownDecisionApi(own('ovhcloud/clef-flash', opper), list)).toBe('opper')
    expect(await ownDecisionApi(own('other/decider', opper), list)).toBe('opper')
    expect(await ownDecisionApi(own('mistral/large', opper), list)).toBe('chat')
  })

  it('eigenInference never asks for a model list', async () => {
    const list = vi.fn(listed([]))
    expect(await ownDecisionApi(target({ source: 'eigeninference' }), list)).toBe('opper')
    expect(list).not.toHaveBeenCalled()
  })

  it('a decision model gets the Decisions body at <base>/decisions', async () => {
    const d = deps({ resolve: async () => own('clef'), decisionApi: async () => 'decisions' })
    const out = await llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, d)
    const [url, init] = vi.mocked(d.fetch).mock.calls[0]!
    expect(url).toBe('https://gateway.example/v1/decisions')
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'clef', state: 's', questions: { mine: { type: 'choice' } } })
    expect(out.answers.mine?.choice).toBe('yes')
  })

  it('a chat model answers through a strict schema at <base>/chat/completions; an answer outside the set still fails loud', async () => {
    const answering = (choice: string) =>
      vi.fn(async () =>
        new Response(JSON.stringify({ model: 'gpt-5', choices: [{ message: { content: JSON.stringify({ mine: { choice, probabilities: { yes: 0.2, no: 0.8 } } }) } }] }), { status: 200 }),
      ) as unknown as typeof fetch
    const d = deps({ resolve: async () => own('gpt-5'), decisionApi: async () => 'chat', fetch: answering('no') })
    const out = await llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, d)
    const [url, init] = vi.mocked(d.fetch).mock.calls[0]!
    expect(url).toBe('https://gateway.example/v1/chat/completions')
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'gpt-5', response_format: { type: 'json_schema', json_schema: { strict: true } } })
    expect(out.answers.mine).toMatchObject({ choice: 'no', confidence: 0.8 })

    const off = deps({ resolve: async () => own('gpt-5'), decisionApi: async () => 'chat', fetch: answering('perhaps') })
    await expect(llmDecide({ userId: 'u', state: 's', questions, task: 'decisions.judge', kindId: 'k' }, off)).rejects.toBeInstanceOf(DecisionOutOfSetError)
  })
})

describe('llmDecide on Opper (eigenInference provider opper)', () => {
  const opperTarget = (): SlotTarget =>
    target({
      model: 'ovhcloud/clef-flash',
      pool: 'opper',
      route: 'ovhcloud/clef-flash',
      source: 'eigeninference',
      config: { ...target().config, provider: 'platform', eigenInferenceProvider: 'opper', baseUrl: 'https://api.opper.ai/v3/compat' },
    })
  const answer = {
    model: 'clef-flash',
    answers: { mine: { type: 'choice', choice: 'yes', probabilities: { yes: 0.9, no: 0.1 }, confidence: 0.9 } },
    usage: { input_tokens: 40, output_tokens: 2 },
  }

  it('posts the unchanged Decisions body to <base>/v1/systemone; cost from the x-opper-cost header', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json', 'x-opper-cost': '0.000021' } }),
    )
    const d = deps({ resolve: async () => opperTarget(), fetch: fetchMock as unknown as typeof fetch })
    const out = await llmDecide({ userId: 'u', state: 'Invoice #44', questions, logContext: 'k' }, d)
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.opper.ai/v3/compat/v1/systemone')
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({
      model: 'ovhcloud/clef-flash',
      state: 'Invoice #44',
      questions: { mine: { type: 'choice', instructions: questions.mine.instructions, criteria: questions.mine.criteria } },
    })
    expect(out).toMatchObject({ model: 'clef-flash', costUsd: 0.000021, answers: { mine: { choice: 'yes', confidence: 0.9 } } })
    expect(d.logged[0]).toMatchObject({ gatewayHost: 'api.opper.ai', baseCostUsd: 0.000021 })
  })
})
