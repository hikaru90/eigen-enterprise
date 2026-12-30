import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * A skill marked "always" is used for every request it fits. "Does it fit this request?" is a closed
 * question, so it is Clef's: one call per message for all of a person's always-skills together.
 */
export type SkillAppliesInput = { request: string; skill: { id: string; name: string; whenToUse: string } }

const REQUEST_CHARS = 6_000
const request = (i: SkillAppliesInput) => `# Request to the assistant\n${i.request.slice(0, REQUEST_CHARS)}`
const about = (i: SkillAppliesInput) => `Skill: ${i.skill.name}\nWhen to use it: ${i.skill.whenToUse}`

export const assistantSkillApplies = defineDecisionKind<SkillAppliesInput, 'applies' | 'does_not_apply'>({
  id: 'assistant.skill_applies',
  module: 'assistant',
  title: 'Does this request need this skill?',
  instructions:
    'A company keeps written skills: how a certain kind of work is to be done. Somebody just asked an AI assistant for something. Is answering this request the kind of work the skill is for?',
  choices: ['applies', 'does_not_apply'],
  criteria: {
    applies: 'To answer the request, the assistant does the work the skill’s “when to use it” describes, even when the request does not name the skill.',
    does_not_apply: 'The request asks for something else, is small talk or a lookup, or only mentions the topic of the skill or the skill itself.',
  },
  status: 'enforced',
  task: 'assistant.skill_match',
  lowConfidence: 0,
  state: (i) => `${request(i)}\n\n# The skill\n${about(i)}`,
  batch: { state: request, question: about },
  // The person's words: the log keeps only their length.
  logInput: (i) => ({ skillId: i.skill.id, requestChars: i.request.length }),
})
