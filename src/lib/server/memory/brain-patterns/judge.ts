import type { PatternsLlmInput } from './input'
import { llmChatCompletion, type ChatMessage } from '$lib/server/llm/llm-client'
import { parseLlmJsonPayload } from '$lib/server/memory/llm-json-content'
import { INSIGHT_MAX_LENGTH, PATTERNS_MAX_COUNT, PATTERN_MAX_THOUGHT_IDS } from './contract'

/**
 * The brain patterns judge (ported from eigenMesh Patterns): ONE LLM call over structured
 * summaries of the person's last weeks. It only WRITES (insight, titles, distillations) and
 * cites catalog ids; it picks no category — eigenMesh's `kind` (a closed set) was dropped here
 * (decision shape picks the engine: a closed-set answer would be a Clef question). The answer is
 * validated by validatePatternsPayload; nothing here re-reads strings for meaning.
 */

function extractChatContent(response: unknown): string {
  const choices = (response as { choices?: Array<{ message?: { content?: string } }> }).choices
  const content = choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new Error('runBrainPatternsJudge: missing LLM content')
  return content
}

const SYSTEM = [
  'You are the quiet part of a company brain. You read structured summaries of how one person',
  'has been capturing thoughts over the last few weeks and you notice the patterns in what',
  'they keep returning to — the human shape of it, not the raw graph.',
  '',
  'Return ONLY JSON, no prose, no markdown:',
  '{ "insight": "one sentence", "patterns": [ { "title": "2-6 words", "distillation": "1-3 sentences", "thoughtIds": ["…"] } ] }',
  '',
  `- insight: ONE sentence (≤ ${INSIGHT_MAX_LENGTH} chars) addressed to the person, in the voice of a calm`,
  '  friend who noticed something ("Lately, you keep returning to the studio rebuild."). Describe what',
  '  was captured, never judge the person. Never mention counts, models, embeddings or processing.',
  `- patterns: 0 to ${PATTERNS_MAX_COUNT} patterns, most telling first. Only name a pattern the`,
  '  catalog actually supports; fewer honest patterns beat more vague ones.',
  `- thoughtIds: 1 to ${PATTERN_MAX_THOUGHT_IDS} ids copied EXACTLY from the thoughtCatalog`,
  '  entries this pattern draws on. Never invent or alter an id.',
  '- Write insight, titles and distillations in the dominant language of the catalog summaries.',
  '- Use thoughtsPerDay, categoryMix, communityActivity and threadActivity as context for',
  '  rhythm and focus; use the thoughtCatalog summaries to understand what the thoughts are about.',
].join('\n')

export function buildBrainPatternsJudgeMessages(input: PatternsLlmInput): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: [
        `Structured summaries for the last ${input.window.days} days (${input.window.startDate} → ${input.window.endDate}):`,
        JSON.stringify(input, null, 2),
      ].join('\n'),
    },
  ]
}

/** Runs the judge and returns the parsed (not yet validated) JSON payload. */
export async function runBrainPatternsJudge(userId: string, input: PatternsLlmInput): Promise<unknown> {
  const response = await llmChatCompletion({
    userId,
    messages: buildBrainPatternsJudgeMessages(input),
    temperature: 0,
    responseFormat: 'json_object',
    task: 'brain.memory_patterns',
    contentOrigin: 'memory',
  })
  return parseLlmJsonPayload(extractChatContent(response))
}
