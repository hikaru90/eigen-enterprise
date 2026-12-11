import { describe, expect, it } from 'vitest'
import { InMemoryApprovalStore, StaticApprovalPolicy } from '$lib/kernel/approvals'
import type { LoopEngine } from '$lib/kernel/engine'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryJourneyStore } from '$lib/kernel/playbook'
import { KernelRegistry } from '$lib/kernel/registry'
import {
  HARNESS_OBSERVATION_HEADER,
  JourneyAwareAgentRuntime,
  ORCHESTRATOR_AGENT_ID,
  WEBSITE_FOUNDING_JOURNEY,
  orchestratorAgentConfig,
} from './brain'
import {
  ONBOARDING_HANDOFF_INSTRUCTION,
  type OnboardingFacts,
} from './onboarding-context'

/** The person every brain turn acts as (CB3: no person, no turn): the owner, an admin. */
const AS_OWNER = { person: { id: 'owner-1', roles: ['admin', 'member'] } }

/**
 * Assisted onboarding hand-off: after the scripted setup, the ORCHESTRATOR
 * AGENT speaks first (with the onboarding context block) and opens the
 * website journey itself via the exact start marker. Fake engines, real
 * runtime + registry + journey store.
 */

type Fx = {
  runtime: JourneyAwareAgentRuntime
  journeys: InMemoryJourneyStore
  inputs: Array<{ engine: string; input: string; ownerText?: string }>
  script: string[]
  facts: { current: OnboardingFacts | null }
}

const handedOff: OnboardingFacts = {
  welcomeCompleted: true,
  adminAccount: true,
  email: true,
  aiProvider: true,
  website: 'not_started',
}

function fixture(): Fx {
  const sink = new InMemoryEventSink()
  const registry = new KernelRegistry({
    eventSink: sink,
    approvalPolicy: new StaticApprovalPolicy(new Set()),
    approvalStore: new InMemoryApprovalStore(),
    vcsCommitter: null,
  })
  const inputs: Fx['inputs'] = []
  const script: string[] = []
  const facts: Fx['facts'] = { current: handedOff }
  const journeys = new InMemoryJourneyStore()

  const fake = (engine: string): LoopEngine => ({
    run: async (_sessionId, input, ctx) => {
      inputs.push({ engine, input, ...(ctx.ownerText !== undefined ? { ownerText: ctx.ownerText } : {}) })
      const reply = script.shift()
      if (reply === undefined) throw new Error('fake engine: script exhausted')
      return reply
    },
  })

  const runtime = new JourneyAwareAgentRuntime({
    registry,
    isToolActive: async () => true,
    eventSink: sink,
    journeys,
    spec: WEBSITE_FOUNDING_JOURNEY,
    // Only u1 is mid-onboarding; any other person has no onboarding facts.
    onboardingFacts: async (personId) => (personId === 'u1' ? facts.current : null),
  })
  runtime.registerEngine('durable', fake('durable'))
  runtime.registerAgent(orchestratorAgentConfig())
  return { runtime, journeys, inputs, script, facts }
}

describe('onboarding hand-off — the agent takes over after the scripted setup', () => {
  it('the first turn comes from the orchestrator agent — the hand-off instruction only, no onboarding block', async () => {
    const fx = fixture()
    fx.script.push('You did it — your company is set up. What would you like to do first?')

    const reply = await fx.runtime.dispatchOnboardingHandoff('s1', undefined, { person: { id: 'u1', roles: ['admin', 'member'] } })

    expect(reply).toBe('You did it — your company is set up. What would you like to do first?')
    expect(fx.inputs).toHaveLength(1)
    expect(fx.inputs[0]!.input).toBe(ONBOARDING_HANDOFF_INSTRUCTION)
    expect(fx.inputs[0]!.input).not.toContain('[company onboarding context]')
    // App-made turn: no owner words, so run feeds show no Input line for it.
    expect(fx.inputs[0]!.ownerText).toBe('')
    // The hand-off never opens the journey by itself — the owner answers first.
    expect(await fx.journeys.getActive(WEBSITE_FOUNDING_JOURNEY.kind)).toBeNull()
  })

  it('the hand-off itself marks the end of the scripted setup (the wizard stamp may still be in flight)', async () => {
    const fx = fixture()
    fx.facts.current = { ...handedOff, welcomeCompleted: false }
    fx.script.push('You did it.')
    await expect(fx.runtime.dispatchOnboardingHandoff('s1', undefined, { person: { id: 'u1', roles: ['admin', 'member'] } })).resolves.toBe('You did it.')
  })

  it('website already under way: the precondition goes to the agent, which answers — nothing thrown', async () => {
    const fx = fixture()
    fx.facts.current = { ...handedOff, website: 'in_progress' }
    fx.script.push('Welcome back — your website is already on its way.')
    await expect(fx.runtime.dispatchOnboardingHandoff('s1', undefined, { person: { id: 'u1', roles: ['admin', 'member'] } })).resolves.toBe(
      'Welcome back — your website is already on its way.',
    )
    expect(fx.inputs).toHaveLength(1)
    expect(fx.inputs[0]!.input).toContain(HARNESS_OBSERVATION_HEADER)
    expect(fx.inputs[0]!.input).toContain('"code":"onboarding_inactive"')
    expect(fx.inputs[0]!.input).toContain('in_progress')
  })

  it('a failing onboarding-facts read during the hand-off reaches the agent', async () => {
    const fx = fixture()
    fx.runtime = new JourneyAwareAgentRuntime({
      registry: new KernelRegistry({ eventSink: new InMemoryEventSink(), vcsCommitter: null }),
      isToolActive: async () => true,
      eventSink: new InMemoryEventSink(),
      journeys: fx.journeys,
      spec: WEBSITE_FOUNDING_JOURNEY,
      onboardingFacts: async () => {
        throw new Error('db down')
      },
    })
    const seen: string[] = []
    fx.runtime.registerEngine('durable', {
      run: async (_s, input) => {
        seen.push(input)
        return 'Hi! Good to see you.'
      },
    })
    fx.runtime.registerAgent(orchestratorAgentConfig())
    await expect(fx.runtime.dispatchOnboardingHandoff('s1', undefined, { person: { id: 'u1', roles: ['admin', 'member'] } })).resolves.toBe(
      'Hi! Good to see you.',
    )
    expect(seen[0]).toContain('onboarding.facts')
    expect(seen[0]).toContain('db down')
  })

  it('ordinary turns after the welcome carry no onboarding block (owner, website not started)', async () => {
    const fx = fixture()
    fx.script.push('Sure.')
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'not yet', undefined, { person: { id: 'u1', roles: ['admin', 'member'] } })
    expect(fx.inputs[0]!.input).toBe('not yet')
    expect(await fx.journeys.getActive(WEBSITE_FOUNDING_JOURNEY.kind)).toBeNull()
  })

  it('ordinary turns carry no onboarding block for a member whose first run set welcomeCompleted', async () => {
    const fx = fixture()
    fx.script.push('Hi.')
    // u1's facts say welcome done + website not started; a member role must not change that outcome either.
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'hello', undefined, { person: { id: 'u1', roles: ['member'] } })
    expect(fx.inputs[0]!.input).toBe('hello')
  })

  it('a reply that happens to contain the retired start marker opens no journey', async () => {
    const fx = fixture()
    fx.script.push('Great — what’s your company called?\n[[onboarding:website:start]]')
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'yes, website', undefined, { person: { id: 'u1', roles: ['admin', 'member'] } })
    expect(await fx.journeys.getActive(WEBSITE_FOUNDING_JOURNEY.kind)).toBeNull()
  })

  it('no onboarding block for a person who is not onboarding, or once the website is done', async () => {
    const fx = fixture()
    fx.script.push('hi', 'hi')
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'hello', undefined, AS_OWNER)
    fx.facts.current = { ...handedOff, website: 'done' }
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'hello', undefined, { person: { id: 'u1', roles: ['admin', 'member'] } })
    expect(fx.inputs.map((i) => i.input)).toEqual(['hello', 'hello'])
  })

  it('an active founding journey idle for more than a day is abandoned, not injected', async () => {
    const fx = fixture()
    const row = await fx.journeys.create(WEBSITE_FOUNDING_JOURNEY.kind, {
      stepIndex: 0,
      answers: {},
      captured: [],
      artifacts: [],
      specVersion: WEBSITE_FOUNDING_JOURNEY.specVersion,
    })
    // InMemoryJourneyStore hands back its stored row: age it past the idle limit.
    row.updatedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    fx.script.push('Hi.')
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'what is on today?', undefined, AS_OWNER)
    expect(fx.inputs[0]!.input).toBe('what is on today?')
    expect(await fx.journeys.getActive(WEBSITE_FOUNDING_JOURNEY.kind)).toBeNull()
  })

  it('an active founding journey touched recently still drives the turn', async () => {
    const fx = fixture()
    await fx.journeys.create(WEBSITE_FOUNDING_JOURNEY.kind, {
      stepIndex: 0,
      answers: {},
      captured: [],
      artifacts: [],
      specVersion: WEBSITE_FOUNDING_JOURNEY.specVersion,
    })
    fx.script.push('Nice.')
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'Kindred Digital Labs', undefined, AS_OWNER)
    expect(fx.inputs[0]!.input.startsWith('[company journey context')).toBe(true)
  })
})
