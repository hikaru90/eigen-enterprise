import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { BrainPatternsView } from '$lib/memory/brain-patterns/view'
import { LIGHTNING_ALL_ANSWERS, LIGHTNING_KINDS, type LightningView } from '$lib/memory/lightning'
import { liveMemoryWriterOf, requireWriter, type MemoryWriter } from './assistant-writes'
import { BRAIN_MOMENT_TOOL_NAMES } from './manifest'

/**
 * Brain patterns and lightning questions (wishes 2026-12-03 stream M, ported from eigenMesh)
 * as registry tools: the brain page, the Projects page and the dashboard are clients of these,
 * so the CLI, MCP and the agent read and answer exactly what the person sees. All three act on
 * the person's OWN Memory (assistant-writes.ts: the brain for the person it answers).
 *
 * memory.patterns         read: what the brain noticed across the person's recent thoughts.
 * memory.lightning_next   read: the current one-tap question (may write today's deck: 1 call).
 * memory.lightning_answer write: apply an answer, returns the next card.
 */

export { BRAIN_MOMENT_TOOL_NAMES }

const graphSchema = z.object({
  nodes: z.array(z.object({ id: z.string(), label: z.string(), type: z.string() })),
  edges: z.array(z.object({ sourceId: z.string(), targetId: z.string(), predicate: z.string() })),
})

export const brainPatternsViewSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    day: z.string(),
    createdAt: z.string(),
    windowDays: z.number().int(),
    insight: z.string(),
    patterns: z.array(z.object({ title: z.string(), distillation: z.string(), thoughtIds: z.array(z.string()), graph: graphSchema })),
    thoughtPreviews: z.array(z.object({ id: z.string(), summary: z.string() })),
  }),
  z.object({ status: z.literal('empty'), day: z.string(), windowDays: z.number().int() }),
])

const answerEnum = z.enum(LIGHTNING_ALL_ANSWERS)

export const lightningViewSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('card'),
    remaining: z.number().int(),
    card: z.object({
      id: z.string(),
      kind: z.enum(LIGHTNING_KINDS),
      text: z.string(),
      why: z.string(),
      suggestedStep: z.string().nullable(),
      answers: z.array(answerEnum),
      task: z.object({ thoughtId: z.string(), title: z.string() }).nullable(),
      project: z.object({ id: z.string(), label: z.string() }).nullable(),
    }),
  }),
  z.object({ state: z.literal('clear') }),
  z.object({ state: z.literal('limit') }),
])

export type BrainMomentToolDeps = {
  writerOf?: (ctx: ToolContext) => Promise<MemoryWriter | null>
  patterns?: (userId: string) => Promise<BrainPatternsView>
  lightningNext?: (writer: MemoryWriter) => Promise<LightningView>
  lightningAnswer?: (writer: MemoryWriter, input: { cardId: string; answer: string }) => Promise<LightningView>
}

const sourceOf = (w: MemoryWriter) => (w.kind === 'self' ? ('api' as const) : ('agent' as const))

async function livePatterns(userId: string): Promise<BrainPatternsView> {
  const [{ getBrainPatterns }, { liveBrainPatternsDeps }] = await Promise.all([
    import('$lib/server/memory/brain-patterns/service'),
    import('$lib/server/memory/brain-patterns/store'),
  ])
  return getBrainPatterns(userId, liveBrainPatternsDeps)
}

async function liveLightning() {
  const [service, { liveLightningStore }] = await Promise.all([
    import('$lib/server/memory/lightning/service'),
    import('$lib/server/memory/lightning/store'),
  ])
  return { service, liveLightningStore }
}

const emptyInput = z.object({}).strict()
const answerInput = z
  .object({
    card_id: z.string().uuid().describe('The card id from memory.lightning_next.'),
    answer: answerEnum.describe(
      'One of the card’s answers: do → done | not_now; sort → done | drop | keep | not_now; unblock → yes | someday | finished | not_now.',
    ),
  })
  .strict()

export function createBrainMomentTools(opts: BrainMomentToolDeps = {}): ToolDescriptor[] {
  const writerOf = opts.writerOf ?? liveMemoryWriterOf
  const patterns = opts.patterns ?? livePatterns
  const next =
    opts.lightningNext ??
    (async (w: MemoryWriter) => {
      const { service, liveLightningStore } = await liveLightning()
      return service.lightningNext(w.userId, liveLightningStore({ source: sourceOf(w) }))
    })
  const answer =
    opts.lightningAnswer ??
    (async (w: MemoryWriter, input: { cardId: string; answer: string }) => {
      const { service, liveLightningStore } = await liveLightning()
      return service.lightningAnswer(w.userId, input, liveLightningStore({ source: sourceOf(w) }))
    })
  const base: Pick<ToolDescriptor, 'module' | 'permission'> = { module: 'memory', permission: { roles: ['admin', 'member', 'agent'] } }

  return [
    {
      ...base,
      name: 'memory.patterns',
      summary:
        'Brain patterns (Memory › Company brain): what the brain noticed across the person’s own thoughts of the last 21 days — one insight sentence and up to 5 patterns (title, distillation, the thoughtIds it cites, and its slice of the knowledge graph: entities + relations), plus short previews of the cited thoughts. Written once per day (the first read of the day makes one AI call); status "empty" when nothing readable was captured in the window. Only the person’s own Memory.',
      auditClass: 'read',
      inputSchema: emptyInput,
      outputSchema: brainPatternsViewSchema,
      handler: async (ctx) => {
        const w = requireWriter(await writerOf(ctx))
        return patterns(w.userId)
      },
    },
    {
      ...base,
      name: 'memory.lightning_next',
      summary:
        'The person’s current lightning question: one quick card about their own pile, answerable in one tap — kind do (an open task in a project), sort (a task in no project) or unblock (an active project with nothing left to do, with a suggested next step). state "card" (with its answers and how many remain), "clear" (nothing needs them) or "limit" (3 decks today). When no card is pending it writes today’s next deck (one AI call). Answer with memory.lightning_answer, only when the person says so.',
      auditClass: 'read',
      inputSchema: emptyInput,
      outputSchema: lightningViewSchema,
      handler: async (ctx) => {
        return next(requireWriter(await writerOf(ctx)))
      },
    },
    {
      ...base,
      name: 'memory.lightning_answer',
      summary:
        'Answer the person’s lightning question (card_id from memory.lightning_next) and get the next card. done completes the task; drop archives it (soft); keep hides it 30 days; not_now hides it until tomorrow; yes (unblock) captures the suggested step as the project’s next action; someday / finished set the project’s status. Only on the person’s explicit word.',
      auditClass: 'mutate',
      activity: () => fact('activity_memory_lightning_answer'),
      inputSchema: answerInput,
      outputSchema: lightningViewSchema,
      handler: async (ctx, input) => {
        const i = answerInput.parse(input)
        return answer(requireWriter(await writerOf(ctx)), { cardId: i.card_id, answer: i.answer })
      },
    },
  ]
}
