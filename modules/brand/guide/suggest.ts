import type { Locale, Step } from './steps'
import { z } from 'zod'
import type { AiTaskId } from '$lib/ai-usage/tasks'
import type { ChatMessage } from '$lib/server/llm/llm-client'
import { parseLlmJsonPayload } from '$lib/server/memory/llm-json-content'
import { extractChatContent } from '$lib/server/ontology/llm-json'
import { writtenSoFar, type Guide } from './progress'
import { judgeTexts, type GuideDecide } from './review'
import { GuideError } from './types'

/**
 * Suggestions for a step's answer: the language model writes three from what the company wrote
 * itself, the decision model says of each whether it is good. The one writes, the other decides
 * (owner maxim). Nothing is saved; the person takes one and changes it.
 */

export const SUGGESTIONS = 3
const ATTEMPTS = 3

export type GuideChat = (input: { userId: string; messages: ChatMessage[]; temperature?: number; task: AiTaskId; responseFormat?: 'json_object' }) => Promise<unknown>
export type Suggestion = { text: string; verdict: string }

const LANGUAGE: Record<Locale, string> = { en: 'English', de: 'German (address the company’s team as „ihr“ only if you must address anyone; write the sentences in the „wir“ form)' }

export function suggestMessages(guide: Guide, step: Step, locale: Locale): ChatMessage[] {
  if (!step.suggest) throw new GuideError('invalid', `There is nothing to suggest for "${step.title.en}".`)
  const system = [
    'You help a company write its brand guideline. You write suggestions; a person chooses and changes them.',
    `Write ${step.suggest.task}.`,
    `What a good one does: ${step.judge?.criterion ?? step.good?.en ?? ''}`,
    step.weak ? `Never like this: "${step.weak[locale]}"` : '',
    step.better ? `Good ones of other companies (for the form only, never take their content): ${Object.values(step.better).map((e) => `"${e[locale]}"`).join(' ')}` : '',
    'Use only what the company wrote below. Invent no facts, numbers, customers, promises or history. If little is written, stay close to it.',
    'Plain everyday words, short sentences, no advertising language, no dashes, no exclamation marks.',
    `Write in ${LANGUAGE[locale]}.`,
    `Give ${SUGGESTIONS} that differ in what they say, not only in wording. Return JSON only: { "suggestions": ["…", "…", "…"] }`,
  ]
  return [
    { role: 'system', content: system.filter(Boolean).join('\n') },
    { role: 'user', content: JSON.stringify({ the_company_wrote: writtenSoFar(guide, step.id) }, null, 1) },
  ]
}

const output = z.object({ suggestions: z.array(z.string().trim().min(1).max(600)).length(SUGGESTIONS) }).strict()

export async function suggestTexts(
  deps: { chat: GuideChat; decide: GuideDecide },
  input: { guide: Guide; step: Step; locale: Locale; userId: string },
): Promise<Suggestion[]> {
  const messages = suggestMessages(input.guide, input.step, input.locale)
  let lastError = ''
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const response = await deps.chat({ userId: input.userId, messages, temperature: 0.8, task: 'branding.guide_suggest', responseFormat: 'json_object' })
    let texts: string[]
    try {
      texts = output.parse(parseLlmJsonPayload(extractChatContent(response))).suggestions
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
      console.warn('[brand.guide_suggest] attempt failed', { attempt, error: lastError.slice(0, 200) })
      continue
    }
    const judged = await judgeTexts(deps.decide, input.guide, input.step, texts, input.userId)
    return judged.sort((a, b) => Number(b.verdict === 'good') - Number(a.verdict === 'good'))
  }
  throw new GuideError('upstream', `The AI’s suggestions couldn’t be read (${ATTEMPTS} tries: ${lastError.slice(0, 200)}). Try again.`)
}

/** Live: on the company's AI provider, attributed to whoever asked. */
export const liveGuideChat: GuideChat = async (input) => {
  const { llmChatCompletion } = await import('$lib/server/llm/llm-client')
  const { onCompanyProvider } = await import('$lib/server/llm/company-provider')
  return onCompanyProvider(() => llmChatCompletion(input))
}
