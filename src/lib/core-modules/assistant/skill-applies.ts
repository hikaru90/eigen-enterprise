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
    'A company keeps written skills for its AI assistant: how a certain kind of work is to be done. Somebody marked this skill to be used every time it fits, and somebody just asked the assistant for something. Does doing what they ask include work of the kind the skill is for?',
  choices: ['applies', 'does_not_apply'],
  criteria: {
    applies:
      'Doing it includes the kind of work “when to use it” describes. The request is mostly one concrete case of that work and names neither the skill nor the kind: for a skill about writing texts, a post, an email or an article to write is a case; for a skill about offers, “offer Acme 20 chairs” is.',
    does_not_apply: 'Nothing they ask for is that kind of work: it is other work, a lookup, or a question or small talk that only gets an ordinary answer in the chat.',
  },
  status: 'enforced',
  task: 'assistant.skill_match',
  lowConfidence: 0,
  state: (i) => `${request(i)}\n\n# The skill\n${about(i)}`,
  batch: { state: request, question: about },
  // The person's words: the log keeps only their length.
  logInput: (i) => ({ skillId: i.skill.id, requestChars: i.request.length }),
})
