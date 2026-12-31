import type { SkillLine, SkillsForTurnPort } from './skills-context'
import { describe, expect, it } from 'vitest'
import { InMemoryApprovalStore, StaticApprovalPolicy } from '$lib/kernel/approvals'
import type { LoopEngine } from '$lib/kernel/engine'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryJourneyStore } from '$lib/kernel/playbook'
import { KernelRegistry } from '$lib/kernel/registry'
import { SKILL_NOTE } from '$lib/skills/skill'
import { JourneyAwareAgentRuntime, ORCHESTRATOR_AGENT_ID, WEBSITE_FOUNDING_JOURNEY, orchestratorAgentConfig } from './brain'

/** The skills of a turn: names only, once per conversation; one it must use every time. */
const AS_OWNER = { person: { id: 'owner-1', roles: ['admin', 'member'] } }
const posts: SkillLine = { id: 'p1', name: 'stop-slop', whenToUse: 'For any prose', version: '1' }

function fixture(port: SkillsForTurnPort) {
  const sink = new InMemoryEventSink()
  const registry = new KernelRegistry({ eventSink: sink, approvalPolicy: new StaticApprovalPolicy(new Set()), approvalStore: new InMemoryApprovalStore(), vcsCommitter: null })
  const inputs: { input: string; ownerText?: string }[] = []
  const engine: LoopEngine = {
    run: async (_s, input, ctx) => {
      inputs.push({ input, ...(ctx.ownerText === undefined ? {} : { ownerText: ctx.ownerText }) })
      return 'ok'
    },
  }
  const runtime = new JourneyAwareAgentRuntime({ registry, isToolActive: async () => true, eventSink: sink, journeys: new InMemoryJourneyStore(), spec: WEBSITE_FOUNDING_JOURNEY, skillsForTurn: port, spentUsdToday: async () => 0 })
  runtime.registerEngine('durable', engine)
  runtime.registerAgent(orchestratorAgentConfig())
  const say = (text: string, session = 's1') => runtime.dispatch(ORCHESTRATOR_AGENT_ID, session, text, undefined, AS_OWNER)
  return { runtime, inputs, say }
}

describe('the skills in a turn', () => {
  it('names the ones that fit, never their text; the person’s words stay their own', async () => {
    const asked: unknown[] = []
    const fx = fixture(async (...a) => (asked.push(a), { required: [], offered: [posts] }))
    await fx.say('write a LinkedIn post')
    expect(asked).toEqual([['owner-1', 'write a LinkedIn post', 'person']])
    const [turn] = fx.inputs
    expect(turn!.input).toContain('{"skill_id":"p1","name":"stop-slop","when_to_use":"For any prose"}')
    expect(turn!.input).toContain('skills.open')
    expect(turn!.input).toContain(SKILL_NOTE)
    expect(turn!.input.endsWith('write a LinkedIn post')).toBe(true)
    expect(turn!.ownerText).toBe('write a LinkedIn post')
  })

  it('one to choose from is named once per conversation, again after an edit; a required one every time', async () => {
    let offered = [posts]
    let required: SkillLine[] = []
    const fx = fixture(async () => ({ required, offered }))
    await fx.say('a')
    await fx.say('b')
    expect(fx.inputs[1]!.input).toBe('b')
    offered = [{ ...posts, version: '2' }]
    await fx.say('c')
    expect(fx.inputs[2]!.input).toContain('stop-slop')
    offered = []
    required = [posts]
    for (const text of ['d', 'e']) await fx.say(text)
    for (const turn of fx.inputs.slice(3)) expect(turn.input).toContain('Open each one first')
    await fx.say('a', 's2')
    expect(fx.inputs[5]!.input).toContain('stop-slop')
  })

  it('without a skill a turn carries nothing; when choosing fails the AI is told and still answers', async () => {
    const none = fixture(async () => ({ required: [], offered: [] }))
    await none.say('hi')
    expect(none.inputs).toEqual([{ input: 'hi' }])
    const broken = fixture(async () => {
      throw new Error('Clef gave no answer')
    })
    await broken.say('hi')
    expect(broken.inputs[0]!.input).toContain('"tool":"skills.for_turn"')
    expect(broken.inputs[0]!.input.endsWith('hi')).toBe(true)
  })

  it('an AI co-worker’s turn asks as itself, by what the turn is about', async () => {
    const asked: unknown[] = []
    const fx = fixture(async (...a) => (asked.push(a), { required: [], offered: [posts] }))
    const principal = { id: 'cw-1', kind: 'coworker' as const, roles: ['member'], agentId: 'coworker-1' }
    const { actsAs: _person, ...config } = orchestratorAgentConfig()
    fx.runtime.registerAgent({ ...config, id: 'coworker-1', actsAs: { kind: 'self', principalFor: async () => principal, dailySpendCapUsd: 5 } } as never)
    await fx.runtime.dispatchAsAgent('coworker-1', 'cs1', 'write the weekly post', undefined, {} as never)
    await fx.runtime.dispatchAsAgent('coworker-1', 'cs2', 'Olga: go on', undefined, { about: 'the offer for a customer' })
    expect(asked).toEqual([['cw-1', 'write the weekly post', 'coworker'], ['cw-1', 'the offer for a customer', 'coworker']])
    expect(fx.inputs[0]!.input).toContain('stop-slop')
    expect(fx.inputs[0]!.ownerText).toBe('write the weekly post')
  })
})
