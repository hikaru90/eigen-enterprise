import type { SkillHead } from './store'
import { describe, expect, it } from 'vitest'
import { OFFERED_SKILLS, skillsForTurn, type SkillMatchDeps } from './match'
import { suggestedItems } from './suggested-inbox'

const skill = (name: string, over: Partial<SkillHead> = {}): SkillHead => ({
  id: name, userId: 'u1', name, whenToUse: `for ${name}`, sourceUrl: null, license: null, audience: 'private', enabled: true, review: false, alwaysUse: false,
  createdAt: new Date(0), updatedAt: new Date(0), ...over,
})

function setup(skills: SkillHead[], fits: string[] = []) {
  const asked: string[] = []
  const deps: SkillMatchDeps = {
    list: async () => skills,
    nearest: async (_v, _t, among, limit) => (asked.push('nearest'), [...among].reverse().slice(0, limit)),
    applies: async (_v, _t, among) => (asked.push('applies'), among.map((s) => fits.includes(s.name))),
  }
  const run = async (text = 'write a post') => {
    const { required, offered } = await skillsForTurn(deps, 'u1', text)
    return { required: required.map((s) => s.name), offered: offered.map((s) => s.name) }
  }
  return { asked, run }
}

describe('the skills of one message', () => {
  it('a few are all named without asking a model; one switched off never is', async () => {
    const { run, asked } = setup([skill('posts'), skill('mails', { enabled: false })])
    expect(await run()).toEqual({ required: [], offered: ['posts'] })
    expect(asked).toEqual([])
  })

  it('of many, only the nearest', async () => {
    const { run, asked } = setup(Array.from({ length: 9 }, (_, i) => skill(`s${i}`)))
    expect((await run()).offered).toHaveLength(OFFERED_SKILLS)
    expect(asked).toEqual(['nearest'])
  })

  it('an always-skill is required when the message needs it, and else still there to choose', async () => {
    const { run } = setup([skill('posts', { alwaysUse: true }), skill('mails', { alwaysUse: true })], ['posts'])
    expect(await run()).toEqual({ required: ['posts'], offered: ['mails'] })
  })
})

describe('the bell', () => {
  it('shows an admin what colleagues suggest, not their own or decided ones', () => {
    const items = suggestedItems([skill('a', { audience: 'proposed', userId: 'u2' }), skill('b', { audience: 'proposed' }), skill('c', { audience: 'company', userId: 'u2' })], 'u1', () => 'Ada', 'en')
    expect(items.map((i) => [i.title, i.detail, i.href])).toEqual([['Ada suggests a skill for everyone', 'a', '/settings/skills?skill=a']])
  })
})
