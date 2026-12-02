import { llmChatCompletion, type ChatMessage } from '$lib/server/llm/llm-client'
import { parseLlmJsonPayload } from '$lib/server/memory/llm-json-content'
import type { LightningPlanItem } from './plan'

/**
 * The lightning deck writer (eigenMesh NOW-5, reshaped): ONE LLM call writes the words of a
 * deck whose cards were already chosen structurally (plan.ts). It writes `text`, `why` and, for
 * unblock cards, `suggestedStep` — it decides nothing: no kind, no order, no target. Post-model
 * code only validates (every planned ref written exactly once, lengths, required fields).
 * Any breach fails the attempt; 3 attempts, then a loud error (no canned cards).
 */

export const LIGHTNING_TEXT_MAX = 140
export const LIGHTNING_WHY_MAX = 100
export const LIGHTNING_STEP_MAX = 140
export const LIGHTNING_ATTEMPTS = 3

export type LightningCardWords = { text: string; why: string; suggestedStep: string | null }

export class LightningDeckError extends Error {
  constructor(message: string) {
    super(`lightning deck: ${message}`)
    this.name = 'LightningDeckError'
  }
}

const SYSTEM = [
  'You write quick one-tap questions that help one person clear their own pile of tasks and projects.',
  'Each card below is already chosen; you only write its words. Return ONLY JSON:',
  '{ "cards": [ { "ref": "…", "text": "…", "why": "…", "suggestedStep": "…" } ] }',
  '',
  `- One entry per card, with its "ref" copied exactly. text ≤ ${LIGHTNING_TEXT_MAX} chars, why ≤ ${LIGHTNING_WHY_MAX} chars.`,
  '- kind "do": text is a concrete instruction to do the task as written ("Send the signed form to the accountant.").',
  '- kind "sort": text asks whether the loose task is still open ("Change the key battery: still open?").',
  `- kind "unblock": the project has nothing left to do. text names the project and asks about one next step; suggestedStep (≤ ${LIGHTNING_STEP_MAX} chars) is that concrete, physically doable step. Only unblock cards have suggestedStep.`,
  '- why: one short reason from the listed facts only (age, deadline, project). Never invent dates, people or facts.',
  '- Describe what is there, never judge the person. Write in the language of the task and project titles.',
].join('\n')

function factsOf(item: LightningPlanItem, now: Date) {
  const ageDays = (iso: string) => Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000))
  if (item.kind === 'unblock') {
    return { ref: item.ref, kind: item.kind, project: item.project.label, deadline: item.project.targetDate }
  }
  return {
    ref: item.ref,
    kind: item.kind,
    task: item.task.title,
    project: item.task.project?.label ?? null,
    capturedDaysAgo: ageDays(item.task.createdAt),
  }
}

export function buildLightningDeckMessages(plan: readonly LightningPlanItem[], now: Date): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Today is ${now.toISOString().slice(0, 10)}. Cards:\n${JSON.stringify(plan.map((i) => factsOf(i, now)), null, 2)}` },
  ]
}

function str(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new LightningDeckError(`${field} must be a non-empty string`)
  const v = value.trim()
  if (v.length > max) throw new LightningDeckError(`${field} is longer than ${max} characters`)
  return v
}

/** Validates the model's JSON against the plan; returns words keyed by ref. */
export function validateLightningDeck(raw: unknown, plan: readonly LightningPlanItem[]): Map<string, LightningCardWords> {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { cards?: unknown }).cards)) {
    throw new LightningDeckError('cards must be an array')
  }
  const byRef = new Map(plan.map((i) => [i.ref, i]))
  const out = new Map<string, LightningCardWords>()
  for (const entry of (raw as { cards: unknown[] }).cards) {
    if (!entry || typeof entry !== 'object') throw new LightningDeckError('each card must be an object')
    const card = entry as Record<string, unknown>
    const ref = typeof card.ref === 'string' ? card.ref : ''
    const item = byRef.get(ref)
    if (!item) throw new LightningDeckError(`unknown ref ${JSON.stringify(card.ref)}`)
    if (out.has(ref)) throw new LightningDeckError(`ref ${ref} written twice`)
    out.set(ref, {
      text: str(card.text, 'text', LIGHTNING_TEXT_MAX),
      why: str(card.why, 'why', LIGHTNING_WHY_MAX),
      suggestedStep: item.kind === 'unblock' ? str(card.suggestedStep, 'suggestedStep', LIGHTNING_STEP_MAX) : null,
    })
  }
  const missing = plan.filter((i) => !out.has(i.ref)).map((i) => i.ref)
  if (missing.length > 0) throw new LightningDeckError(`cards missing: ${missing.join(', ')}`)
  return out
}

function contentOf(response: unknown): string {
  const content = (response as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new LightningDeckError('missing LLM content')
  return content
}

/** Writes the words for a planned deck: up to 3 attempts, then throws the last breach. */
export async function writeLightningDeck(
  userId: string,
  plan: readonly LightningPlanItem[],
  now: Date,
): Promise<Map<string, LightningCardWords>> {
  let last: unknown
  for (let attempt = 1; attempt <= LIGHTNING_ATTEMPTS; attempt++) {
    const response = await llmChatCompletion({
      userId,
      messages: buildLightningDeckMessages(plan, now),
      temperature: 0.2,
      responseFormat: 'json_object',
      task: 'brain.lightning_deck',
      contentOrigin: 'memory',
    })
    try {
      return validateLightningDeck(parseLlmJsonPayload(contentOf(response)), plan)
    } catch (err) {
      last = err
      console.warn('[lightning] deck attempt failed', { attempt, error: err instanceof Error ? err.message : String(err) })
    }
  }
  throw last instanceof Error ? last : new LightningDeckError(String(last))
}
