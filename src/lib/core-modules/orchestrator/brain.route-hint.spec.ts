import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { InMemoryApprovalStore, StaticApprovalPolicy } from '$lib/kernel/approvals'
import type { LoopEngine } from '$lib/kernel/engine'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryJourneyStore } from '$lib/kernel/playbook'
import { KernelRegistry } from '$lib/kernel/registry'
import { JourneyAwareAgentRuntime, ORCHESTRATOR_AGENT_ID, WEBSITE_FOUNDING_JOURNEY, orchestratorAgentConfig } from './brain'
import { REMINDER_TOOL } from './route-hint'

/**
 * The one door's route in the turn it opened (route-hint.ts): a reminder heads that turn's input
 * with the reminder tool; the owner text stays the person's own words; nothing reaches later turns.
 */
const AS_OWNER = { person: { id: 'owner-1', roles: ['admin', 'member'] } }

function fixture(opts: { reminderTool: boolean }) {
  const sink = new InMemoryEventSink()
  const registry = new KernelRegistry({ eventSink: sink, approvalPolicy: new StaticApprovalPolicy(new Set()), approvalStore: new InMemoryApprovalStore(), vcsCommitter: null })
  if (opts.reminderTool) {
    registry.register({
      name: REMINDER_TOOL,
      module: 'memory',
      summary: 'Create a recurring reminder for the person you work for.',
      auditClass: 'mutate',
      activity: () => 'Set a reminder',
      inputSchema: z.object({ title: z.string().min(1), time: z.string() }).strict(),
      permission: { roles: ['member'] },
      handler: async () => ({}),
    })
  }
  const inputs: Array<{ input: string; ownerText?: string; routedAs?: unknown }> = []
  const engine: LoopEngine = {
    run: async (_s, input, ctx) => {
      inputs.push({
        input,
        ...(ctx.ownerText !== undefined ? { ownerText: ctx.ownerText } : {}),
        ...('routedAs' in ctx ? { routedAs: (ctx as { routedAs?: unknown }).routedAs } : {}),
      })
      return 'ok'
    },
  }
  const runtime = new JourneyAwareAgentRuntime({
    registry,
    isToolActive: async () => true,
    eventSink: sink,
    journeys: new InMemoryJourneyStore(),
    spec: WEBSITE_FOUNDING_JOURNEY,
  })
  runtime.registerEngine('durable', engine)
  runtime.registerAgent(orchestratorAgentConfig())
  return { runtime, inputs }
}

const WORDS = 'erinnere mich an Gewerbehaftpflicht abschließen'

describe('the one door’s route in an orchestrator turn', () => {
  it('a reminder: that turn is headed by the route and the reminder tool; the owner text stays their own words', async () => {
    const fx = fixture({ reminderTool: true })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', WORDS, undefined, { ...AS_OWNER, routedAs: 'reminder' })
    const turn = fx.inputs[0]!
    expect(turn.ownerText).toBe(WORDS)
    expect(turn.routedAs).toBeUndefined()
    expect(turn.input.startsWith('[the one door routed this as a reminder]\n')).toBe(true)
    expect(turn.input).toContain(`"name":"${REMINDER_TOOL}"`)
    expect(turn.input).toContain('memory.create_task')
    expect(turn.input.endsWith(`\n\n---\n\n${WORDS}`)).toBe(true)
  })

  it('only that turn: the next message carries nothing of it', async () => {
    const fx = fixture({ reminderTool: true })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', WORDS, undefined, { ...AS_OWNER, routedAs: 'reminder' })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'danke', undefined, AS_OWNER)
    expect(fx.inputs[1]).toEqual({ input: 'danke' })
  })

  it('a question is untouched', async () => {
    const fx = fixture({ reminderTool: true })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'who are our customers?', undefined, { ...AS_OWNER, routedAs: 'question' })
    expect(fx.inputs).toEqual([{ input: 'who are our customers?' }])
  })

  it('a reminder without the reminder tool is handed to the agent as an observation; the turn still runs', async () => {
    const fx = fixture({ reminderTool: false })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', WORDS, undefined, { ...AS_OWNER, routedAs: 'reminder' })
    expect(fx.inputs[0]!.input).toContain('"tool":"one_door.route_hint"')
    expect(fx.inputs[0]!.input.endsWith(WORDS)).toBe(true)
  })
})
