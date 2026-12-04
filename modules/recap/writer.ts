import type { RecapFacts, RecapLocale, RecapWriter } from './types'

/**
 * The recap's one model call (through the gateway, src/lib/server/llm): it turns the facts code
 * picked into a short text in the member's language. It only writes — whether a recap is sent and
 * what is in it was decided before (facts.ts, run.ts). Post-model code only validates: an empty or
 * over-long reply is refused, never repaired.
 */

/** A recap is a few sentences; a longer reply is refused. */
export const MAX_RECAP_CHARS = 1200

const LANGUAGE: Record<RecapLocale, string> = { en: 'English', de: 'German (informal "du")' }

type ChatMessage = { role: 'system' | 'user'; content: string }

export function recapMessages(input: { name: string; locale: RecapLocale; facts: RecapFacts }): [ChatMessage, ChatMessage] {
  const system = [
    `You write ${input.name}'s short daily recap of their company workspace, in ${LANGUAGE[input.locale]}.`,
    'Use only the facts in the JSON you are given; leave out sections that are null or empty. Never add, guess or round numbers.',
    'Say what happened as plain observations (who did what, how many). Never judge or evaluate a person or their work.',
    'Two to four short sentences, plain text: no greeting, no sign-off, no markdown, no lists, no emojis.',
    'Address the reader directly. "today" lists their appointments of the day: mention them last, briefly.',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify({ name: input.name, facts: input.facts }) },
  ]
}

export type WriterDeps = {
  /** The gateway's chat completion (llmChatCompletion), run on the company's provider by the caller. */
  complete: (input: {
    userId: string
    messages: ChatMessage[]
    temperature: number
    task: 'recap.daily'
    contentOrigin: 'memory'
  }) => Promise<unknown>
}

function replyText(response: unknown): string {
  const choices = (response as { choices?: unknown } | null)?.choices
  const content = Array.isArray(choices)
    ? (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content
    : undefined
  if (typeof content !== 'string' || content.trim() === '') throw new Error('recap: the model gave no recap text')
  return content.trim()
}

export function createRecapWriter(d: WriterDeps): RecapWriter {
  return async ({ memberId, name, locale, facts }) => {
    const response = await d.complete({
      userId: memberId,
      messages: recapMessages({ name, locale, facts }),
      temperature: 0.2,
      task: 'recap.daily',
      // The facts are the member's own workspace: never written to the server log or the AI usage log.
      contentOrigin: 'memory',
    })
    const text = replyText(response)
    if (text.length > MAX_RECAP_CHARS)
      throw new Error(`recap: the model's recap is too long (${text.length} characters, at most ${MAX_RECAP_CHARS})`)
    return text
  }
}
