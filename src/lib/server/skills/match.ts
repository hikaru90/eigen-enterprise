import type { SkillHead } from './store'
import type { SkillLine, SkillsForTurnPort } from '$lib/core-modules/orchestrator/skills-context'

/**
 * Which skills one message to the assistant (or an AI co-worker) carries by name: the few nearest to it by
 * the embedding model, for the AI to choose from, and of those marked "always" the ones Clef says it needs
 * as required (the others stay to choose from).
 * Few skills are all named, unasked; with none, a message costs one database read.
 */

/** Skills a message offers at most. */
export const OFFERED_SKILLS = 5
/** Always-skills Clef is asked about at most, the nearest first. */
export const ASKED_SKILLS = 8
const QUERY_CHARS = 4_000

export type SkillMatchDeps = {
  list(viewerId: string): Promise<SkillHead[]>
  /** The nearest to `text`, best first, by the embedding model, paid by the viewer. */
  nearest(viewerId: string, text: string, skills: SkillHead[], limit: number): Promise<SkillHead[]>
  /** Clef, one answer per skill. */
  applies(viewerId: string, text: string, skills: SkillHead[]): Promise<boolean[]>
}

const line = (s: SkillHead): SkillLine => ({ id: s.id, name: s.name, whenToUse: s.whenToUse, version: s.updatedAt.toISOString() })

export async function skillsForTurn(d: SkillMatchDeps, viewerId: string, text: string, kind: 'person' | 'coworker'): Promise<{ required: SkillLine[]; offered: SkillLine[] }> {
  const on = (await d.list(viewerId)).filter((s) => s.enabled || (kind === 'coworker' && s.coworkersOnly))
  if (on.length === 0 || !text.trim()) return { required: [], offered: [] }
  const few = async (skills: SkillHead[], limit: number) => (skills.length <= limit ? skills : d.nearest(viewerId, text.slice(0, QUERY_CHARS), skills, limit))
  const [offered, always] = await Promise.all([few(on.filter((s) => !s.alwaysUse), OFFERED_SKILLS), few(on.filter((s) => s.alwaysUse), ASKED_SKILLS)])
  const applies = always.length > 0 ? await d.applies(viewerId, text, always) : []
  // "Always" never means less than an ordinary skill: one Clef does not require is still there to choose.
  return { required: always.filter((_, i) => applies[i]).map(line), offered: [...always.filter((_, i) => !applies[i]), ...offered].slice(0, OFFERED_SKILLS).map(line) }
}

let index: import('$lib/kernel/tool-search').ToolVectorIndex | null = null

const liveDeps: SkillMatchDeps = {
  list: async (viewerId) => (await import('./store')).liveSkillStore.list(viewerId),
  nearest: async (viewerId, text, skills, limit) => {
    const [{ createToolVectorIndex }, { llmCreateEmbeddings, describeEmbeddingModel }, { extractEmbeddings }] = await Promise.all([
      import('$lib/kernel/tool-search'),
      import('$lib/server/llm/llm-client'),
      import('$lib/server/llm/embedding'),
    ])
    // In memory only: a private skill's vector is kept nowhere else.
    index ??= createToolVectorIndex({
      model: describeEmbeddingModel,
      embed: async (userId, input) => extractEmbeddings(await llmCreateEmbeddings({ userId, input, task: 'assistant.skill_match', contentOrigin: 'memory' })),
    })
    return index.rank(skills.map((s) => ({ name: s.name, summary: s.whenToUse, skill: s })), text, limit, viewerId).then((r) => r.map((x) => x.skill))
  },
  applies: async (viewerId, text, skills) => {
    const [{ decideMany }, { assistantSkillApplies }] = await Promise.all([
      import('$lib/server/decisions/decide'),
      import('$lib/core-modules/assistant/skill-applies'),
    ])
    const results = await decideMany(
      assistantSkillApplies,
      skills.map((s) => ({ input: { request: text, skill: { id: s.id, name: s.name, whenToUse: s.whenToUse } }, subjectUserId: viewerId })),
      { requestedBy: viewerId, judge: { none: true } },
    )
    return results.map((r) => {
      if (r.outcome !== 'decided') throw new Error(`assistant.skill_applies: Clef gave no answer (${r.outcome}).`)
      return r.choice === 'applies'
    })
  },
}

export const liveSkillsForTurn: SkillsForTurnPort = (viewerId, text, kind) => skillsForTurn(liveDeps, viewerId, text, kind)
