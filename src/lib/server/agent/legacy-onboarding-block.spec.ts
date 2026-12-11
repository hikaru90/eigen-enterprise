import type { PiMessage } from './pi-durable'
import { describe, expect, it } from 'vitest'
import {
  LEGACY_ONBOARDING_BLOCK_CLOSE,
  LEGACY_ONBOARDING_BLOCK_OPEN,
  legacyOnboardingExtension,
  stripLegacyOnboardingBlock,
  stripLegacyOnboardingBlocks,
} from './legacy-onboarding-block'

/** Exactly the shape src/lib/core-modules/orchestrator wrote before round 5: block, separator, then the turn input. */
const OLD_BLOCK = [
  LEGACY_ONBOARDING_BLOCK_OPEN,
  'The scripted setup is over; you now guide the owner in this chat (assisted onboarding).',
  '- company email: not set up (offer it later, from settings)',
  LEGACY_ONBOARDING_BLOCK_CLOSE,
].join('\n')
const SEP = '\n\n---\n\n'

describe('replayed history: the retired onboarding block is removed by its delimiters', () => {
  it('strips a leading block plus its separator, keeping everything after it', () => {
    expect(stripLegacyOnboardingBlock(`${OLD_BLOCK}${SEP}[connected repos]${SEP}hello`)).toBe(`[connected repos]${SEP}hello`)
    expect(stripLegacyOnboardingBlock(`${OLD_BLOCK}${SEP}hello`)).toBe('hello')
  })

  it('leaves text without the exact opening delimiter at its start untouched', () => {
    expect(stripLegacyOnboardingBlock('hello')).toBe('hello')
    expect(stripLegacyOnboardingBlock(`quote: ${OLD_BLOCK}`)).toBe(`quote: ${OLD_BLOCK}`)
  })

  it('fails loud on an opening delimiter without its closing one (corrupt history)', () => {
    expect(() => stripLegacyOnboardingBlock(`${LEGACY_ONBOARDING_BLOCK_OPEN}\nno end`)).toThrow(/closing delimiter/)
  })

  it('cleans user messages (string and text-block content) and leaves the rest as is', () => {
    const messages = [
      { role: 'user', content: `${OLD_BLOCK}${SEP}hi`, timestamp: 1 },
      { role: 'user', content: [{ type: 'text', text: `${OLD_BLOCK}${SEP}there` }], timestamp: 2 },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }], timestamp: 3 },
    ] as unknown as PiMessage[]
    const out = stripLegacyOnboardingBlocks(messages)
    expect(out[0]).toMatchObject({ content: 'hi' })
    expect(out[1]).toMatchObject({ content: [{ type: 'text', text: 'there' }] })
    expect(out[2]).toBe(messages[2])
  })

  it('the harness extension strips the block from every model request', async () => {
    const ext = legacyOnboardingExtension()
    const handlers = ext.hooks![0]!.handlers as {
      beforeRequest: (r: { messages: readonly PiMessage[] }) => Promise<{ messages: PiMessage[] }> | { messages: PiMessage[] }
    }
    const out = await handlers.beforeRequest({ messages: [{ role: 'user', content: `${OLD_BLOCK}${SEP}hi`, timestamp: 1 }] as unknown as PiMessage[] })
    expect(out.messages[0]).toMatchObject({ content: 'hi' })
  })
})
