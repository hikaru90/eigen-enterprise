import { GenerationTask, defineExtension, hook, type Extension, type PiMessage } from './pi-durable'

/**
 * Round 5 (owner, 2026-12-04): the orchestrator no longer prepends the
 * "assisted onboarding" context block to chat turns — it kept steering the
 * assistant to bring up the website and other setup on its own. Durable
 * conversations stored before that still carry the block inside their user
 * inputs, so it is removed when that history is replayed to the model (every
 * request and every compaction summary). Matching is structural only: the
 * exact opening and closing delimiter lines the code wrote, at the very start
 * of the input, plus the separator that followed. Storage keeps everything.
 */
export const LEGACY_ONBOARDING_BLOCK_OPEN = '[company onboarding context]'
export const LEGACY_ONBOARDING_BLOCK_CLOSE = '[/company onboarding context]'
/** The separator the orchestrator wrote between context blocks and the turn input. */
const LEGACY_SEPARATOR = '\n\n---\n\n'

export function stripLegacyOnboardingBlock(text: string): string {
  if (!text.startsWith(`${LEGACY_ONBOARDING_BLOCK_OPEN}\n`)) return text
  const close = text.indexOf(`\n${LEGACY_ONBOARDING_BLOCK_CLOSE}`)
  if (close < 0) {
    throw new Error('a stored input opens the retired onboarding context block without its closing delimiter')
  }
  const rest = text.slice(close + 1 + LEGACY_ONBOARDING_BLOCK_CLOSE.length)
  return rest.startsWith(LEGACY_SEPARATOR) ? rest.slice(LEGACY_SEPARATOR.length) : rest
}

/** The same messages, user inputs without the retired block (unchanged messages keep their identity). */
export function stripLegacyOnboardingBlocks(messages: readonly PiMessage[]): PiMessage[] {
  return messages.map((m) => {
    if (m.role !== 'user') return m
    if (typeof m.content === 'string') {
      const content = stripLegacyOnboardingBlock(m.content)
      return content === m.content ? m : { ...m, content }
    }
    let changed = false
    const content = m.content.map((block) => {
      if (block.type !== 'text') return block
      const text = stripLegacyOnboardingBlock(block.text)
      if (text === block.text) return block
      changed = true
      return { ...block, text }
    })
    return changed ? { ...m, content } : m
  })
}

export const LEGACY_ONBOARDING_EXTENSION = 'ee.legacy-onboarding-strip'

/** Installed on the harness registry: every model request replays history without the retired block. */
export function legacyOnboardingExtension(): Extension {
  return defineExtension({
    name: LEGACY_ONBOARDING_EXTENSION,
    hooks: [
      hook(GenerationTask, {
        beforeRequest: ({ messages }) => ({ messages: stripLegacyOnboardingBlocks(messages) }),
      }),
    ],
  })
}
