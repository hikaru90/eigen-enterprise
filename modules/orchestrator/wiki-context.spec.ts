import type { ConnectedReposPort } from './repos-context'
import type { WikiTurnContextPort } from './wiki-context'
import { describe, expect, it } from 'vitest'
import { InMemoryApprovalStore, StaticApprovalPolicy } from '$lib/kernel/approvals'
import type { LoopEngine } from '$lib/kernel/engine'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryJourneyStore } from '$lib/kernel/playbook'
import { KernelRegistry } from '$lib/kernel/registry'
import { JourneyAwareAgentRuntime, ORCHESTRATOR_AGENT_ID, WEBSITE_FOUNDING_JOURNEY, orchestratorAgentConfig } from './brain'

/**
 * The company wiki in a turn (plan/phase-brain-wiki.md W4): an explicit, typed runtime option.
 * Wired only where it is set (the eval's wiki/hybrid arms today); without it a turn is unchanged.
 */
const AS_OWNER = { person: { id: 'owner-1', roles: ['admin', 'member'] } }

function fixture(opts: { wiki?: WikiTurnContextPort; repos?: ConnectedReposPort }) {
  const sink = new InMemoryEventSink()
  const registry = new KernelRegistry({ eventSink: sink, approvalPolicy: new StaticApprovalPolicy(new Set()), approvalStore: new InMemoryApprovalStore(), vcsCommitter: null })
  const inputs: Array<{ input: string; ownerText?: string }> = []
  const asked: string[] = []
  const engine: LoopEngine = {
    run: async (_s, input, ctx) => {
      inputs.push({ input, ...(ctx.ownerText !== undefined ? { ownerText: ctx.ownerText } : {}) })
      return 'ok'
    },
  }
  const wiki: WikiTurnContextPort | undefined = opts.wiki
    ? async (personId) => {
        asked.push(personId)
        return opts.wiki!(personId)
      }
    : undefined
  const runtime = new JourneyAwareAgentRuntime({
    registry,
    isToolActive: async () => true,
    eventSink: sink,
    journeys: new InMemoryJourneyStore(),
    spec: WEBSITE_FOUNDING_JOURNEY,
    ...(opts.repos ? { connectedRepos: opts.repos } : {}),
    ...(wiki ? { wikiTurnContext: wiki } : {}),
  })
  runtime.registerEngine('durable', engine)
  runtime.registerAgent(orchestratorAgentConfig())
  return { runtime, inputs, asked }
}

describe('the company wiki in an orchestrator turn', () => {
  it('prepends the wiki block read for the turn’s person; the owner text stays their own words', async () => {
    const fx = fixture({ wiki: async () => '[company wiki]\n…\n[/company wiki]' })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'who are our customers?', undefined, AS_OWNER)
    expect(fx.asked).toEqual(['owner-1'])
    expect(fx.inputs[0]).toEqual({ input: '[company wiki]\n…\n[/company wiki]\n\n---\n\nwho are our customers?', ownerText: 'who are our customers?' })
  })

  it('comes after the connected repos block when both are there', async () => {
    const fx = fixture({ wiki: async () => '[company wiki]', repos: async () => [{ fullName: 'o/r', lastPushAt: null, openPulls: 0, summary: null, summaryStale: false, driveFolderId: null }] })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'hi', undefined, AS_OWNER)
    const input = fx.inputs[0]!.input
    expect(input.indexOf('[connected GitHub repos]')).toBeLessThan(input.indexOf('[company wiki]'))
    expect(input.endsWith('[company wiki]\n\n---\n\nhi')).toBe(true)
  })

  it('no option, or an empty wiki (null) → the turn is untouched', async () => {
    const none = fixture({})
    await none.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'hello', undefined, AS_OWNER)
    expect(none.inputs).toEqual([{ input: 'hello' }])
    const empty = fixture({ wiki: async () => null })
    await empty.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'hello', undefined, AS_OWNER)
    expect(empty.inputs).toEqual([{ input: 'hello' }])
  })

  it('a failing read is handed to the agent as an observation; the turn still runs', async () => {
    const fx = fixture({
      wiki: async () => {
        throw new Error('db down')
      },
    })
    await fx.runtime.dispatch(ORCHESTRATOR_AGENT_ID, 's1', 'hello', undefined, AS_OWNER)
    expect(fx.inputs[0]!.input).toContain('"tool":"brain.wiki_context"')
    expect(fx.inputs[0]!.input.endsWith('hello')).toBe(true)
  })
})
