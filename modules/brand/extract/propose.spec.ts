import { describe, expect, it, vi } from 'vitest'
import { expandSeeds } from '../style-format/expand'
import { validSeeds } from '../style-format/seeds.spec'
import {
  proposeCandidates,
  proposeCandidatesFromGuide,
  type ChatCompletionFn,
} from './propose'

function validSeedsResponse(): string {
  return JSON.stringify({ seeds: validSeeds({ chromaCurve: 'muted' }) })
}

function chatResponse(content: string): unknown {
  return { choices: [{ message: { role: 'assistant', content } }] }
}

function mockChat(
  impl: (temperature: number) => string,
): ChatCompletionFn & { mock: ReturnType<typeof vi.fn> } {
  const fn = vi.fn(async (input: { temperature?: number }) =>
    chatResponse(impl(input.temperature ?? 0)),
  )
  return fn as unknown as ChatCompletionFn & { mock: ReturnType<typeof vi.fn> }
}

describe('proposeCandidates', () => {
  it('makes three gateway calls with the pinned temperature ladder and json_object mode, on the assistant chat model', async () => {
    const chat = mockChat(() => validSeedsResponse())
    const candidates = await proposeCandidates(
      { chatCompletion: chat },
      { userId: 'owner-1', digest: 'SITE: x', priorRounds: [] },
    )
    expect(candidates).toHaveLength(3)
    expect(chat.mock.calls.map((c) => c[0].temperature)).toEqual([0.4, 0.7, 1.0])
    for (const call of chat.mock.calls) {
      // No modelOverride: the gateway routes the person's chat slot, the model the assistant runs on.
      expect('modelOverride' in call[0]).toBe(false)
      expect(call[0].responseFormat).toBe('json_object')
      expect(call[0].userId).toBe('owner-1')
      expect(call[0].task).toBe('branding.extract')
      expect(call[0].aiSessionId).toBeUndefined()
    }
  })

  it('labels candidates Color-led / Type-led / Structure-led and expands seeds', async () => {
    const chat = mockChat(() => validSeedsResponse())
    const candidates = await proposeCandidates(
      { chatCompletion: chat },
      { userId: 'u', digest: 'd', priorRounds: [] },
    )
    expect(candidates.map((c) => c.label)).toEqual(['Color-led', 'Type-led', 'Structure-led'])
    for (const candidate of candidates) {
      if (!('seeds' in candidate)) throw new Error('expected a valid candidate')
      expect(candidate.cssVars['--background']).toMatch(/^oklch\(/)
      expect(expandSeeds(candidate.seeds).cssVars).toEqual(candidate.cssVars)
    }
  })

  it('injects the seed shape, digest and prior verdicts into the prompts', async () => {
    const chat = mockChat(() => validSeedsResponse())
    await proposeCandidates(
      { chatCompletion: chat },
      {
        userId: 'u',
        digest: 'SITE: Kindred — unique palette evidence',
        priorRounds: [
          {
            round: 1,
            verdict: { chosen: 0, note: 'too corporate' },
            candidateLabels: ['Color-led', 'Type-led', 'Structure-led'],
          },
        ],
      },
    )
    const [system, user] = chat.mock.calls[0][0].messages
    expect(system.role).toBe('system')
    expect(system.content).toContain('seedColor')
    expect(system.content).toContain('ONLY JSON')
    expect(user.content).toContain('Kindred — unique palette evidence')
    expect(user.content).toContain('Round 1')
    expect(user.content).toContain('chosen: Color-led')
    expect(user.content).toContain('too corporate')
  })

  it('records an invalid candidate as {label, error} instead of failing the round', async () => {
    const chat = mockChat((temperature) =>
      temperature === 0.7 ? 'not json at all' : validSeedsResponse(),
    )
    const candidates = await proposeCandidates(
      { chatCompletion: chat },
      { userId: 'u', digest: 'd', priorRounds: [] },
    )
    expect(candidates).toHaveLength(3)
    const invalid = candidates[1]
    expect(invalid.label).toBe('Type-led')
    expect('error' in invalid && invalid.error.length > 0).toBe(true)
  })

  it('throws loud when all three candidates are invalid', async () => {
    const chat = mockChat(() => 'garbage')
    await expect(
      proposeCandidates(
        { chatCompletion: chat },
        { userId: 'u', digest: 'd', priorRounds: [] },
      ),
    ).rejects.toThrow(/all three extraction candidates invalid/)
  })

  it('surfaces zod violations of the seed shape as loud errors (all-invalid -> throw)', async () => {
    const bad = JSON.stringify({ seeds: { ...validSeeds(), grain: 42 } })
    const chat = mockChat(() => bad)
    await expect(
      proposeCandidates(
        { chatCompletion: chat },
        { userId: 'u', digest: 'd', priorRounds: [] },
      ),
    ).rejects.toThrow(/grain/)
  })

})

describe('proposeCandidatesFromGuide', () => {
  const pdfGuide = {
    filename: 'Kindred CI.pdf',
    mime: 'application/pdf' as const,
    base64: 'JVBERi0xLjc=',
  }
  const pngGuide = { filename: 'moodboard.png', mime: 'image/png' as const, base64: 'iVBORw0KGgo=' }

  it('sends the guide with every lens call: same ladder, the assistant chat model, json mode, the existing seed shape', async () => {
    const chat = mockChat(() => validSeedsResponse())
    const candidates = await proposeCandidatesFromGuide(
      { chatCompletion: chat },
      {
        userId: 'owner-1',
        guide: pdfGuide,
        priorRounds: [],
        aiSessionId: 's-1',
      },
    )
    expect(candidates.map((c) => c.label)).toEqual(['Color-led', 'Type-led', 'Structure-led'])
    expect(chat.mock.calls.map((c) => c[0].temperature)).toEqual([0.4, 0.7, 1.0])
    for (const call of chat.mock.calls) {
      const input = call[0]
      expect('modelOverride' in input).toBe(false)
      expect(input.responseFormat).toBe('json_object')
      expect(input.task).toBe('branding.extract_guide')
      expect(input.aiSessionId).toBe('s-1')
      const [system, user] = input.messages
      expect(system.content).toContain('brand guide')
      expect(system.content).toContain('seedColor')
      expect(system.attachments).toBeUndefined()
      expect(user.content).toContain('Kindred CI.pdf')
      expect(user.attachments).toEqual([
        { type: 'pdf', filename: 'Kindred CI.pdf', base64: 'JVBERi0xLjc=' },
      ])
    }
    for (const candidate of candidates) {
      if (!('seeds' in candidate)) throw new Error('expected a valid candidate')
      expect(expandSeeds(candidate.seeds).cssVars).toEqual(candidate.cssVars)
    }
  })

  it('sends an image guide as an image attachment', async () => {
    const chat = mockChat(() => validSeedsResponse())
    await proposeCandidatesFromGuide(
      { chatCompletion: chat },
      { userId: 'u', guide: pngGuide, priorRounds: [] },
    )
    expect(chat.mock.calls[0][0].messages[1].attachments).toEqual([
      { type: 'image', mime: 'image/png', base64: 'iVBORw0KGgo=' },
    ])
  })

  it('feeds prior verdicts and corrective notes into the next round', async () => {
    const chat = mockChat(() => validSeedsResponse())
    await proposeCandidatesFromGuide(
      { chatCompletion: chat },
      {
        userId: 'u',
        guide: pdfGuide,
        priorRounds: [
          {
            round: 1,
            verdict: { chosen: null, note: 'the green is too loud' },
            candidateLabels: ['Color-led', 'Type-led', 'Structure-led'],
          },
        ],
      },
    )
    const user = chat.mock.calls[0][0].messages[1]
    expect(user.content).toContain('Round 1')
    expect(user.content).toContain('the green is too loud')
  })

  it('validates with the seed schema: invalid output is an error candidate, all invalid throws', async () => {
    const oneBad = mockChat((t) =>
      t === 1.0 ? JSON.stringify({ seeds: { ...validSeeds(), grain: 7 } }) : validSeedsResponse(),
    )
    const mixed = await proposeCandidatesFromGuide(
      { chatCompletion: oneBad },
      { userId: 'u', guide: pdfGuide, priorRounds: [] },
    )
    expect('error' in mixed[2] && mixed[2].error).toMatch(/grain/)
    await expect(
      proposeCandidatesFromGuide(
        { chatCompletion: mockChat(() => 'nope') },
        { userId: 'u', guide: pdfGuide, priorRounds: [] },
      ),
    ).rejects.toThrow(/all three extraction candidates invalid/)
  })

})

describe('reasoning-model responses (wish 8aaccd6b)', () => {
  it('gives reasoning models a budget that fits reasoning plus the seed block', async () => {
    const chat = mockChat(() => validSeedsResponse())
    await proposeCandidates({ chatCompletion: chat }, { userId: 'u', digest: 'd', priorRounds: [] })
    for (const call of chat.mock.calls) {
      expect((call[0] as { maxTokens: number }).maxTokens).toBeGreaterThanOrEqual(16_000)
    }
  })

  it('reads structured content parts', async () => {
    const chat = vi.fn(async () => ({
      choices: [{ message: { role: 'assistant', content: [{ type: 'text', text: validSeedsResponse() }] } }],
    })) as unknown as ChatCompletionFn
    const candidates = await proposeCandidates({ chatCompletion: chat }, { userId: 'u', digest: 'd', priorRounds: [] })
    expect(candidates.every((c) => !('error' in c))).toBe(true)
  })

  it('says the reasoning used the whole budget when content is null with finish_reason length', async () => {
    const chat = vi.fn(async () => ({
      choices: [
        {
          finish_reason: 'length',
          message: { role: 'assistant', content: null, reasoning_content: 'Let me think about the colors…' },
        },
      ],
      usage: { completion_tokens: 16_000 },
    })) as unknown as ChatCompletionFn
    await expect(
      proposeCandidates({ chatCompletion: chat }, { userId: 'u', digest: 'd', priorRounds: [] }),
    ).rejects.toThrow(/reasoning used the whole token budget/)
  })

  it('names the finish reason when the model returns no answer for another reason', async () => {
    const chat = vi.fn(async () => ({
      choices: [{ finish_reason: 'content_filter', message: { role: 'assistant', content: null } }],
    })) as unknown as ChatCompletionFn
    await expect(
      proposeCandidates({ chatCompletion: chat }, { userId: 'u', digest: 'd', priorRounds: [] }),
    ).rejects.toThrow(/no answer \(finish_reason: content_filter\)/)
  })
})
