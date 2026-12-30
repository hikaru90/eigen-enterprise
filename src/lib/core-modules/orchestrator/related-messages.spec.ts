import { describe, expect, it } from 'vitest'
import { InMemoryApprovalStore, StaticApprovalPolicy } from '$lib/kernel/approvals'
import type { LoopEngine } from '$lib/kernel/engine'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryJourneyStore } from '$lib/kernel/playbook'
import { KernelRegistry } from '$lib/kernel/registry'
import { JourneyAwareAgentRuntime, ORCHESTRATOR_AGENT_ID, WEBSITE_FOUNDING_JOURNEY, orchestratorAgentConfig } from './brain'
import type { RelatedMessagesPort } from './related-messages'

const PERSON = { person: { id: 'mia', roles: ['member'] } }
const old = { id: 'm-1', at: '2026-05-01T08:00:00.000Z', text: 'Lena wohnt in Lübeck', shortened: false }

function fixture(port: RelatedMessagesPort) {
  const sink = new InMemoryEventSink()
  const registry = new KernelRegistry({ eventSink: sink, approvalPolicy: new StaticApprovalPolicy(new Set()), approvalStore: new InMemoryApprovalStore(), vcsCommitter: null })
  const inputs: Array<{ input: string; ownerText?: string }> = []
  const asked: unknown[] = []
  const engine: LoopEngine = {
    run: async (_s, input, ctx) => {
      inputs.push({ input, ...(ctx.ownerText !== undefined ? { ownerText: ctx.ownerText } : {}) })
      return 'ok'
    },
  }
  const runtime = new JourneyAwareAgentRuntime({
    registry,
    isToolActive: async () => true,
    eventSink: sink,
    journeys: new InMemoryJourneyStore(),
    spec: WEBSITE_FOUNDING_JOURNEY,
    relatedMessages: async (personId, turn) => {
      asked.push([personId, turn])
      return port(personId, turn)
    },
  })
  runtime.registerEngine('durable', engine)
  runtime.registerAgent(orchestratorAgentConfig())
  const say = (text: string, turnId?: string, sessionId = 's1') =>
    runtime.dispatch(ORCHESTRATOR_AGENT_ID, sessionId, text, undefined, { ...PERSON, ...(turnId ? { turnId } : {}) })
  return { say, inputs, asked }
}

describe('the person’s related older messages in a turn', () => {
  it('heads the turn as data; the owner text stays the person’s own words', async () => {
    const fx = fixture(async () => [old])
    await fx.say('Wo wohnt Lena?', 't1')
    expect(fx.asked).toEqual([['mia', { sessionId: 's1', text: 'Wo wohnt Lena?', exclude: [] }]])
    const turn = fx.inputs[0]!
    expect(turn.input).toContain(JSON.stringify({ id: 'm-1', at: old.at, text: old.text }))
    expect(turn.input.endsWith('\n\n---\n\nWo wohnt Lena?')).toBe(true)
    expect(turn.ownerText).toBe('Wo wohnt Lena?')
  })

  it('does not send a message again that this chat already has; another chat starts anew', async () => {
    const fx = fixture(async (_p, { exclude }) => (exclude.includes('m-1') ? [] : [old]))
    await fx.say('Wo wohnt Lena?', 't1')
    await fx.say('Und Lena heute?', 't2')
    expect(fx.inputs[1]).toEqual({ input: 'Und Lena heute?' })
    await fx.say('Lena?', 't3', 's2')
    expect(fx.inputs[2]!.input).toContain('m-1')
  })

  it('only the app’s own chat gets it: a dispatch that names no turn (Telegram, follow-up) asks nothing', async () => {
    const fx = fixture(async () => [old])
    await fx.say('Wo wohnt Lena?')
    expect(fx.asked).toEqual([])
    expect(fx.inputs).toEqual([{ input: 'Wo wohnt Lena?' }])
  })

  it('a failing read is handed to the agent; the turn still runs', async () => {
    const fx = fixture(async () => {
      throw new Error('db down')
    })
    await fx.say('hello', 't1')
    expect(fx.inputs[0]!.input).toContain('"tool":"assistant.related_messages"')
    expect(fx.inputs[0]!.input.endsWith('hello')).toBe(true)
  })
})
