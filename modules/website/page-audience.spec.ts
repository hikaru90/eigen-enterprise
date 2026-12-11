import { describe, expect, it, vi } from 'vitest'
import { bindTestHost, TestToolError as KernelError } from 'eigen-sdk/official/test-kernel'

// toolError throws the test kernel's TestToolError (named KernelError, carrying the code).
bindTestHost()
import { TestLlmHttpError as LlmHttpError, TestLlmNotConfiguredError as LlmNotConfiguredError } from 'eigen-sdk/official/test-kernel'
import { bindWebsiteTestHost } from './test-host'
import {
  AUDIENCE_JSON_SCHEMA,
  AUDIENCE_MAX_ATTEMPTS,
  buildAudienceMessages,
  createPageAudienceClassifier,
  liveAudienceChat,
  NO_PROVIDER_MESSAGE,
  parseAudienceOutput,
  shadowedAudienceClassifier,
  type AudienceChat,
  type PageDraft,
} from './page-audience'

/**
 * Is this public website content or an internal document? (Contribute: pitch
 * decks, project descriptions and funding documents must never become website
 * pages.) The model judges — one gateway call with a JSON schema; code only
 * validates the answer (AGENTS.md: no string heuristics for meaning).
 */

const answer = (json: unknown) => ({ choices: [{ message: { content: typeof json === 'string' ? json : JSON.stringify(json) } }] })

const pitchDeck: PageDraft = {
  slug: 'pitch-deck',
  title: 'Seed pitch deck',
  body: '# Seed round\n\nWe raise €1.5M at a €8M pre-money valuation. Burn: €40k/month.',
  kind: 'doc',
  visibility: 'private',
}

describe('buildAudienceMessages', () => {
  it('states the rule, the JSON schema, and the page as data', () => {
    const [system, user] = buildAudienceMessages(pitchDeck)
    expect(system).toMatchObject({ role: 'system' })
    expect(system!.content).toContain(JSON.stringify(AUDIENCE_JSON_SCHEMA))
    expect(system!.content).toMatch(/public website/i)
    expect(system!.content).toMatch(/internal document/i)
    // The routing the refusal names is part of the judge's framing too.
    expect(system!.content).toMatch(/Drive/)
    expect(system!.content).toMatch(/Memory › Documents/)
    expect(user).toMatchObject({ role: 'user' })
    const page = JSON.parse(String(user!.content).slice(String(user!.content).indexOf('{')))
    expect(page).toEqual({
      slug: 'pitch-deck',
      title: 'Seed pitch deck',
      kind: 'doc',
      visibility: 'private',
      body: pitchDeck.body,
    })
  })

  it('bounds the prompt: a very long body is cut and says so', () => {
    const long = { ...pitchDeck, body: 'x'.repeat(50_000) }
    const [, user] = buildAudienceMessages(long)
    expect(String(user!.content).length).toBeLessThan(20_000)
    expect(String(user!.content)).toContain('truncated')
  })
})

describe('parseAudienceOutput', () => {
  it('accepts exactly the schema', () => {
    expect(parseAudienceOutput(answer({ audience: 'internal_document', reason: 'Investor terms and burn rate.' }))).toEqual({
      audience: 'internal_document',
      reason: 'Investor terms and burn rate.',
    })
    expect(parseAudienceOutput(answer('```json\n{"audience":"public_website","reason":"A product page."}\n```'))).toEqual({
      audience: 'public_website',
      reason: 'A product page.',
    })
  })

  it('throws on anything else (no guessed verdict)', () => {
    expect(() => parseAudienceOutput(answer('Hello from mock gateway.'))).toThrow()
    expect(() => parseAudienceOutput(answer({ audience: 'maybe', reason: 'x' }))).toThrow(/schema/)
    expect(() => parseAudienceOutput(answer({ audience: 'public_website' }))).toThrow(/schema/)
    expect(() => parseAudienceOutput(answer({ audience: 'public_website', reason: 'x', extra: 1 }))).toThrow(/schema/)
  })
})

describe('createPageAudienceClassifier', () => {
  it('asks the gateway once, in JSON mode at temperature 0, attributed to the caller', async () => {
    const chat = vi.fn<AudienceChat>().mockResolvedValue(answer({ audience: 'internal_document', reason: 'Fundraising terms.' }))
    const classify = createPageAudienceClassifier({ chat })
    await expect(classify({ userId: 'u1', page: pitchDeck })).resolves.toEqual({
      audience: 'internal_document',
      reason: 'Fundraising terms.',
    })
    expect(chat).toHaveBeenCalledTimes(1)
    expect(chat).toHaveBeenCalledWith({
      userId: 'u1',
      messages: buildAudienceMessages(pitchDeck),
      temperature: 0,
      task: 'website.page_audience',
      responseFormat: 'json_object',
    })
  })

  it(`retries an unreadable answer, then fails loud after ${AUDIENCE_MAX_ATTEMPTS} tries`, async () => {
    const chat = vi
      .fn<AudienceChat>()
      .mockResolvedValueOnce(answer('not json'))
      .mockResolvedValueOnce(answer({ audience: 'public_website', reason: 'Landing page copy.' }))
    await expect(createPageAudienceClassifier({ chat })({ userId: 'u1', page: pitchDeck })).resolves.toMatchObject({
      audience: 'public_website',
    })

    const broken = vi.fn<AudienceChat>().mockResolvedValue(answer('not json'))
    await expect(createPageAudienceClassifier({ chat: broken })({ userId: 'u1', page: pitchDeck })).rejects.toThrow(
      /could not be read/,
    )
    expect(broken).toHaveBeenCalledTimes(AUDIENCE_MAX_ATTEMPTS)
  })

  it('no AI provider or a refusal is not retried and creates nothing: a plain error', async () => {
    const none = vi.fn<AudienceChat>().mockRejectedValue(new LlmNotConfiguredError('no provider'))
    const err = await createPageAudienceClassifier({ chat: none })({ userId: 'u1', page: pitchDeck }).catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err).toMatchObject({ code: 'not_configured' })
    expect(none).toHaveBeenCalledTimes(1)

    const refused = vi.fn<AudienceChat>().mockRejectedValue(new LlmHttpError(429, 'slow down'))
    await expect(createPageAudienceClassifier({ chat: refused })({ userId: 'u1', page: pitchDeck })).rejects.toThrow(
      /HTTP 429/,
    )
    expect(refused).toHaveBeenCalledTimes(1)
  })
})

describe('liveAudienceChat', () => {
  it('goes through the LLM gateway (ctx.llm) on the company provider (never a direct provider call)', async () => {
    const chat = vi.fn().mockResolvedValue(answer({ audience: 'public_website', reason: 'ok' }))
    const onCompanyProvider = vi.fn(<T,>(fn: () => Promise<T>) => fn())
    bindWebsiteTestHost({ llm: { chat, onCompanyProvider } })
    const input = {
      userId: 'u1',
      messages: buildAudienceMessages(pitchDeck),
      temperature: 0,
      task: 'website.page_audience',
      responseFormat: 'json_object' as const,
    }
    await expect(liveAudienceChat(input)).resolves.toEqual(answer({ audience: 'public_website', reason: 'ok' }))
    expect(onCompanyProvider).toHaveBeenCalledTimes(1)
    expect(chat).toHaveBeenCalledWith(input)
  })
})

describe('shadowedAudienceClassifier (CB2: website.page_audience in shadow)', () => {
  // With the core's decide and its decision log: modules/website-page-audience.spec.ts.
  it('shadow: the guard acts on the chat judge’s verdict, reason included', async () => {
    const judge = vi.fn(async () => ({ audience: 'internal_document' as const, reason: 'Investor terms.' }))
    const classify = shadowedAudienceClassifier(judge, async (_kind, _input, opts) => ({
      outcome: 'decided',
      choice: await opts.judge.current(),
      source: 'current_judge',
    }))
    await expect(classify({ userId: 'u1', page: pitchDeck })).resolves.toEqual({ audience: 'internal_document', reason: 'Investor terms.' })
  })

  it('enforced: Jev’s choice is used, its criterion is the reason', async () => {
    const classify = shadowedAudienceClassifier(
      async () => ({ audience: 'public_website' as const, reason: 'unused' }),
      async () => ({ outcome: 'decided', choice: 'internal_document', source: 'jev' }),
    )
    const out = await classify({ userId: 'u1', page: pitchDeck })
    expect(out.audience).toBe('internal_document')
    expect(out.reason).toMatch(/investors/)
  })

  it('no decision fails loud; nothing is changed', async () => {
    const classify = shadowedAudienceClassifier(
      async () => ({ audience: 'public_website' as const, reason: 'x' }),
      async () => ({ outcome: 'pending' }),
    )
    await expect(classify({ userId: 'u1', page: pitchDeck })).rejects.toThrow(/gave no decision/)
  })
})
