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

/**
 * "Show me how" (plan §2): the language model rewrites the person's own answer once, taking our
 * tip for what the decision model found into account. It keeps their content; it never decides.
 */
export function sharpenMessages(guide: Guide, step: Step, locale: Locale, answer: string, tip: string | null): ChatMessage[] {
  if (!step.suggest) throw new GuideError('invalid', `There is nothing to sharpen for "${step.title.en}".`)
  const system = [
    'You help a company write its brand guideline. A person wrote the answer below; you show them how it could read sharper. They choose whether to take it.',
    `The answer is ${step.suggest.task}.`,
    `What a good one does: ${step.judge?.criterion ?? step.good?.en ?? ''}`,
    tip ? `What to improve: ${tip}` : '',
    'Keep the person’s own content and meaning; change the wording and the focus only. Use only what they and the company wrote. Invent no facts, numbers, customers, promises or history.',
    'Plain everyday words, short sentences, no advertising language, no dashes, no exclamation marks.',
    `Write in ${LANGUAGE[locale]}.`,
    'Return JSON only: { "suggestions": ["…"] } with exactly one rewritten answer.',
  ]
  return [
    { role: 'system', content: system.filter(Boolean).join('\n') },
    { role: 'user', content: JSON.stringify({ the_answer: answer, the_company_wrote: writtenSoFar(guide, step.id) }, null, 1) },
  ]
}

const output = z.object({ suggestions: z.array(z.string().trim().min(1).max(600)).length(SUGGESTIONS) }).strict()
const sharpened = z.object({ suggestions: z.array(z.string().trim().min(1).max(600)).length(1) }).strict()

export async function suggestTexts(
  deps: { chat: GuideChat; decide: GuideDecide },
  input: { guide: Guide; step: Step; locale: Locale; userId: string; sharpen?: { answer: string; tip: string | null } },
): Promise<Suggestion[]> {
  const messages = input.sharpen ? sharpenMessages(input.guide, input.step, input.locale, input.sharpen.answer, input.sharpen.tip) : suggestMessages(input.guide, input.step, input.locale)
  const shape = input.sharpen ? sharpened : output
  let lastError = ''
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const response = await deps.chat({ userId: input.userId, messages, temperature: input.sharpen ? 0.4 : 0.8, task: 'branding.guide_suggest', responseFormat: 'json_object' })
    let texts: string[]
    try {
      texts = shape.parse(parseLlmJsonPayload(extractChatContent(response))).suggestions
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
