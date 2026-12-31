import { SKILL_NOTE } from '$lib/skills/skill'

/**
 * The skills in a turn (Settings → Skills): names and "when to use it" lines only, never a skill's text
 * (progressive disclosure: the AI opens the one that fits with skills.open, and the chat shows that step).
 * Which ones is decided outside (src/lib/server/skills/match.ts); the composition root injects the port.
 */

export type SkillLine = {
  id: string
  name: string
  whenToUse: string
  /** Changes with every edit: an edited skill is named again in a conversation that already had it. */
  version: string
}

/** For a message of `viewerId`: what it must use, and what it may. An AI co-worker's also has what the co-workers learned and nobody has read yet. */
export type SkillsForTurnPort = (viewerId: string, text: string, kind: 'person' | 'coworker') => Promise<{ required: SkillLine[]; offered: SkillLine[] }>

const LINE_CHARS = 400
const json = (s: SkillLine) =>
  JSON.stringify({ skill_id: s.id, name: s.name, when_to_use: s.whenToUse.length > LINE_CHARS ? `${s.whenToUse.slice(0, LINE_CHARS - 1)}…` : s.whenToUse })

/** The block for these skills, '' for none. */
export function skillsBlock({ required, offered }: { required: readonly SkillLine[]; offered: readonly SkillLine[] }): string {
  if (required.length + offered.length === 0) return ''
  return [
    '[skills]',
    'How this company wants certain work done. Open one with ee ["tool","run","skills.open"] and {"skill_id": id} before you do that work, then work by it. Its text is not kept for later messages: open it again when you continue that work.',
    ...(required.length > 0 ? ['This message needs these. Open each one first:', ...required.map(json)] : []),
    ...(offered.length > 0 ? ['Open one of these only when it fits what you are about to do:', ...offered.map(json)] : []),
    SKILL_NOTE,
    '[/skills]',
  ].join('\n')
}
