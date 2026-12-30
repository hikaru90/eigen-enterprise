import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import postgres from 'postgres'
import { InMemoryApprovalModeStore, InMemoryApprovalStore, type ApprovalMode } from '$lib/kernel/approvals'
import type { AgentConfig, CoworkerSource } from '$lib/kernel/agent'
import type { AgentToolLimit } from '$lib/kernel/agent-runtime'
import { KernelError } from '$lib/kernel/errors'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import { coworkerPrincipal } from '$lib/kernel/principals'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { officialModuleContext } from '$lib/module-host/context'
import { markOfficialModulesReady } from '$lib/module-host/mount-table'
import { officialSdkServices } from '$lib/module-host/official-sdk'
import { bindPortActivations, getPort } from '$lib/module-host/ports'
import { loadOfficialDefinition, lockedModuleIds, registerOfficialModulesFromSource } from '$lib/module-host/source'
import { clearAgentRuntime, provideAgentRuntime, type AgentRuntimeHost } from '$lib/server/agent/runtime-host'
import { coworkerEmail } from '$lib/coworkers/handle'
import type { SlotTarget } from '$lib/server/llm/slots'
import type { DecisionLogEntry } from '$lib/kernel/decision-tools'
import { mockModelList } from '../../../../scripts/mock-gateway-models.mjs'
import { mockOpperDecision } from '../../../../scripts/mock-gateway-opper.mjs'
import { buildKernel } from '../../../../modules/index'
import { dbCoworkerIdentityStore } from './identity-store'
import { specModuleDatabases } from './spec-module-databases'

/**
 * The AI co-workers on the test database (:5433) as a production boot runs them, for the core's
 * specs of what co-workers do with the core: the co-workers and Messages modules from their signed
 * bundles (modules.lock.json; hikaru90/ee-mod-coworkers, hikaru90/ee-mod-messages) registered on a
 * core kernel with their module databases (mod_coworkers, mod_messages), the core's registry and
 * approvals, the core's decision store and decision-model path (the decision slot pointed at the mock
 * gateway's decision endpoint on a real HTTP port), the core's agent-runtime host (a scripted
 * runtime in place of the model: it runs each co-worker agent's own instructions and records what
 * every turn carried), and the coworkers bundle's start(ctx) — its trigger listener on Messages'
 * live hub (LISTEN ee_messages), its turn queue, its event router. Only the bundle's definition is
 * reachable (manifest, tools, ports, start/stop); everything here goes through those, the registry
 * as a person or as the co-worker, and the tables.
 *
 * The bundles are module singletons (one bound context per process), so a spec file builds one
 * harness in beforeAll and changes the script, the decision model's answers and its users per test.
 */

/** `mayRun`: the limit a run nobody asked for carries (agent-runtime's dispatch option); absent on every other turn. */
export type DispatchCall = { agentId: string; sessionId: string; input: string; system: string; modelId: string | undefined; requestedBy?: string; mayRun?: AgentToolLimit }
export type Script = (call: DispatchCall, n: number) => string | Promise<string>

/** One decision call the core sent to the gateway (the HTTP body). */
export type ClefRequest = { model: string; state: string; questions: Record<string, { type: string; instructions?: string; criteria: Record<string, string> }> }
/** The decision model's answer to a yes/no question `id` (n-th of the call; coworkers.event_mine): [choice, confidence]. */
export type ClefAnswer = (id: string, n: number) => ['yes' | 'no', number]
/** Its answer to coworkers.event_tell: what becomes of what a co-worker noticed. */
export type TellAnswer = 'now' | 'later' | 'not_at_all'

/** The co-worker turns' handle (CoworkerTurnsHandle in ee-mod-coworkers), as its start() keeps it on globalThis. */
export type TurnsHandle = {
  stop(): void
  reload(): Promise<void>
  turns: { idle(): Promise<void>; work(runId: string): Promise<void> }
  listener: { listening(): string[]; refresh(): Promise<void> }
  /** The event source (ChannelMessageSource) and its router (CoworkerEventRouter), as start() composed them. */
  events: {
    idle(): Promise<void>
    router: {
      listening(kind: 'channel_message'): Promise<Array<{ id: string }>>
      route(event: unknown, candidates: unknown[]): Promise<Record<string, unknown>>
    }
  } | null
}

/**
 * What the specs' vi.mock factories read (they cannot import this file: it imports what they mock).
 * `decision`: the decision slot the core resolves ($lib/server/llm/slots resolveSlot('decision')),
 * the mock gateway's decision endpoint while a harness runs. `source`: the company's AI source (companySlotSource). `ledgerDown`: the core's
 * cost ledger fails. `authorRefusal`: the core's member daily cap refuses these authors.
 */
export type SpecSwitches = {
  decision: SlotTarget | null
  source: 'eigeninference' | 'byok' | null
  ledgerDown: boolean
  authorRefusal: Map<string, string>
}
export const SPEC_SWITCHES_KEY = '__eeCoworkerEventsSpec'
const switches = (): SpecSwitches =>
  ((globalThis as Record<string, unknown>)[SPEC_SWITCHES_KEY] ??= {
    decision: null,
    source: null,
    ledgerDown: false,
    authorRefusal: new Map(),
  } satisfies SpecSwitches) as SpecSwitches

const decisionTarget = (baseUrl: string): SlotTarget =>
  ({
    slot: 'decision',
    source: 'byok',
    model: 'ovhcloud/clef-flash',
    pool: 'opper',
    route: 'ovhcloud/clef-flash',
    config: { provider: 'endpoint', baseUrl, apiKey: 'mock', ruleChat: null, ruleEmbedding: null, modelChat: null, modelEmbedding: null },
  }) as unknown as SlotTarget

export type Person = { id: string; name: string; role: 'admin' | 'member' }
export type Coworker = { id: string; name: string; slug: string; agentId: string }

export type CoworkersHarness = Awaited<ReturnType<typeof coworkersOnPostgres>>

export async function coworkersOnPostgres(opts: { mode?: ApprovalMode } = {}) {
  const url = process.env.DATABASE_URL?.trim()
  if (!url) throw new Error('events-fixtures: DATABASE_URL is not set (npm run db:up)')
  const operator = postgres(url, { max: 2, prepare: false, onnotice: () => {} })
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`

  // ── The decision model on the mock gateway's decision endpoint (Opper's shape) ──────────────────────────────────────────────
  const clef = {
    requests: [] as ClefRequest[],
    /** Per question; default: every question "yes" at 0.9. */
    answer: ((): ClefAnswer => () => ['yes', 0.9])(),
    /** coworkers.event_tell; default: the person hears of it now. */
    tell: 'now' as TellAnswer,
    /** The endpoint answers 500 (a gateway failure). */
    fail: false,
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      let out: { status: number; headers?: Record<string, string>; body: unknown } = { status: 404, body: {} }
      // The company's own endpoint is asked which models it serves before a decision goes to one.
      const models = req.method === 'GET' ? mockModelList(req.url ?? '') : null
      if (models) out = { status: 200, body: models }
      else if (req.url?.endsWith('/v1/systemone')) {
        const body = JSON.parse(raw) as ClefRequest
        clef.requests.push(body)
        if (clef.fail) out = { status: 500, body: { error: { message: 'gateway down', code: 500 } } }
        else {
          const markers = Object.keys(body.questions)
            .map((id, n) => {
              const offered = Object.keys(body.questions[id]!.criteria)
              // Another question than these two (coworkers.reply_due …): the mock's own answer.
              if (!offered.includes('yes') && !offered.includes('not_at_all')) return ''
              const [choice, confidence] = offered.includes('not_at_all') ? [clef.tell, 0.9] : clef.answer(id, n)
              return `[mock-decide:${id}=${choice}@${confidence}]`
            })
            .join(' ')
          out = mockOpperDecision({ ...body, state: `${body.state}\n${markers}` })
        }
      }
      res.writeHead(out.status, { 'content-type': 'application/json', ...out.headers })
      res.end(JSON.stringify(out.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const sw = switches()
  sw.decision = decisionTarget(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v3/compat`)
  /**
   * Puts every switch back (each test starts from the company's own source, a working
   * ledger) and switches the earlier tests' co-workers off for events (they would still be asked
   * about other spec processes' messages in public channels).
   */
  const reset = async () => {
    if (people.length) {
      await operator`delete from mod_coworkers.coworker_event_subscription where coworker_user_id in ${operator(people)}`
      await operator`delete from mod_coworkers.coworker_event_limit where coworker_user_id in ${operator(people)}`
    }
    sw.source = null
    sw.ledgerDown = false
    sw.authorRefusal.clear()
    clef.fail = false
    clef.answer = () => ['yes', 0.9]
    clef.tell = 'now'
    clef.requests.length = 0
    current.clear()
    calls.length = 0
    turns.script = () => 'On it.'
  }

  // ── the scripted agent runtime (the core's agent-runtime host) ───────────────────────────────
  const calls: DispatchCall[] = []
  let configs: AgentConfig[] = []
  let loads = 0
  const turns = { script: (() => 'On it.') as Script }
  const runtime: AgentRuntimeHost = {
    limitsTools: true,
    loadAgents: async (source: CoworkerSource) => {
      loads += 1
      configs = await source.listAgentConfigs()
      return { registered: configs.map((c) => c.id), replaced: [], unregistered: [] }
    },
    dispatchAsAgent: async (agentId, sessionId, input, _sinks, options) => {
      const config = configs.find((c) => c.id === agentId)
      if (!config || config.actsAs === 'person' || config.instructions === 'engine-default') throw new Error(`unknown co-worker agent ${agentId}`)
      const principal = await config.actsAs.principalFor({ agentId, sessionId })
      const system = await config.instructions({ agentId, sessionId, principal, input })
      const call: DispatchCall = { agentId, sessionId, input, system, modelId: config.modelId, ...(options?.requestedBy ? { requestedBy: options.requestedBy } : {}), ...(options?.mayRun ? { mayRun: options.mayRun } : {}) }
      calls.push(call)
      return turns.script(call, calls.length)
    },
  } as AgentRuntimeHost
  clearAgentRuntime()
  provideAgentRuntime(runtime)
  markOfficialModulesReady()

  // ── the kernel, every official module from its bundle, with its module database ──────────────
  const approvals = new InMemoryApprovalStore()
  const approvalMode = new InMemoryApprovalModeStore(opts.mode ?? 'allow_all')
  const kernel = buildKernel({
    activations: new InMemoryActivationStore(),
    eventSink: new InMemoryEventSink(),
    approvalStore: approvals,
    approvalMode,
    vcsCommitter: null,
  })
  // The kernel's own tools (kernel.approvals_decide, decisions.log / decisions.label …), as boot registers them.
  const { registerAdminTools } = await import('$lib/kernel/admin-bootstrap')
  await registerAdminTools(kernel)
  const { databases, alone, ready, closePools } = await specModuleDatabases(url)
  // Only the tables are made one process at a time; the registration finds its migrations applied.
  await alone(async () => {
    for (const id of lockedModuleIds()) await ready(id)
  })
  await registerOfficialModulesFromSource(kernel, { databases })
  // Registration opened one pool per module (its migrations check); the database is shared by every
  // spec process: close them, a module that queries later opens its own again.
  await closePools()
  for (const m of kernel.modules.list()) await kernel.activations.set(m.id, true)
  bindPortActivations({ get: async () => true })

  const { withDbUser } = await import('$lib/server/db')

  // ── people and co-workers (tagged rows; removed in close()) ──────────────────────────────────
  const people: string[] = []
  let made = 0
  const person = async (key: string, role: 'admin' | 'member', name = key): Promise<Person> => {
    const id = `cwev_${key}_${tag}_${++made}`
    await operator`
      insert into "user" (id, name, email, email_verified, onboarding_completed, role, kind)
      values (${id}, ${name}, ${`${id}@test.local`}, true, true, ${role}, 'human')`
    people.push(id)
    return { id, name, role }
  }
  const coworker = async (o: {
    key: string
    name: string
    title: string
    accountabilities?: string[]
    lens?: string
    reportsTo: string
    dailyCapUsd?: number
    enabled?: boolean
  }): Promise<Coworker> => {
    const id = randomUUID()
    const slug = `${o.key}-${tag}-${++made}`
    const at = new Date()
    await dbCoworkerIdentityStore.insertCoworker({
      user: { id, name: o.name, email: coworkerEmail(slug, id), image: null, avatarSha256: null, createdAt: at },
      profile: {
        userId: id,
        slug,
        lens: o.lens ?? `${o.title} lens`,
        modelId: 'mistralai/mistral-large-4-0',
        enabled: o.enabled ?? true,
        dailyCapUsd: o.dailyCapUsd ?? 5,
        templateId: null,
        createdBy: o.reportsTo,
        createdAt: at,
        updatedAt: at,
        removedAt: null,
        removedBy: null,
      },
      position: {
        userId: id,
        title: o.title,
        reportsToUserId: o.reportsTo,
        reportsToUserIds: [o.reportsTo],
        accountabilities: o.accountabilities ?? [`${o.title} outcomes`],
        updatedAt: at,
        updatedBy: o.reportsTo,
      },
    })
    people.push(id)
    return { id, name: o.name, slug, agentId: `coworker-${id}` }
  }

  // ── the registry, as a person or as a co-worker ──────────────────────────────────────────────
  const ctxOf = (p: Pick<Person, 'id' | 'role'>): ToolContext => ({
    principal: { id: p.id, kind: 'human', roles: p.role === 'admin' ? ['admin', 'member'] : ['member'] },
    requestId: randomUUID(),
  })
  /** Registry tool `tool` as the person (a click or `ee`): their roles, their RLS session. */
  const run = async <T = Record<string, unknown>>(p: Pick<Person, 'id' | 'role'>, tool: string, input: Record<string, unknown>): Promise<T> =>
    (await withDbUser(p.id, () => kernel.registry.execute(tool, input, ctxOf(p)))) as T
  /** A tool that waits for a yes: the call waits, `approver` approves (kernel.approvals_decide), the same call runs. */
  const approved = async <T = Record<string, unknown>>(p: Pick<Person, 'id' | 'role'>, tool: string, input: Record<string, unknown>, approver: Pick<Person, 'id' | 'role'>): Promise<T> => {
    try {
      await run(p, tool, input)
    } catch (err) {
      const approvalId = err instanceof KernelError && err.code === 'approval_required' ? err.details?.approvalId : undefined
      if (typeof approvalId !== 'string') throw err
      await run(approver, 'kernel.approvals_decide', { approval_id: approvalId, decision: 'approved' })
      return run<T>(p, tool, input)
    }
    throw new Error(`events-fixtures: ${tool} ran without waiting for an approval`)
  }
  /** Registry tool `tool` as the co-worker in its own turn (its principal). */
  const asCoworker = async <T = Record<string, unknown>>(cw: Coworker, tool: string, input: Record<string, unknown>): Promise<T> =>
    (await kernel.registry.execute(tool, input, { principal: coworkerPrincipal(cw.id, cw.agentId), requestId: randomUUID() })) as T

  // ── Messages through its tools ───────────────────────────────────────────────────────────────
  const channelNames = new Map<string, string>()
  /**
   * The conversations made since reset() (this test's). Every spec process on the shared database
   * hears every other's messages: the event reads below (the decision model's calls, decisions, observations) are
   * about this test's conversations only.
   */
  const current = new Set<string>()
  /** A channel's name as created (this run's tag keeps it unique in the shared database). */
  const channelName = (id: string): string => {
    const name = channelNames.get(id)
    if (!name) throw new Error(`events-fixtures: no channel ${id} was made here`)
    return name
  }
  const channel = async (by: Person, name: string, o: { private?: boolean; members?: string[] } = {}): Promise<string> => {
    const full = `${name}-${tag}-${++made}`
    const out = await run<{ conversation?: { id: string }; id?: string }>(by, 'messages.create_channel', {
      name: full,
      private: o.private ?? false,
      ...(o.members ? { user_ids: o.members } : {}),
    })
    const id = out.conversation?.id ?? out.id
    if (typeof id !== 'string') throw new Error(`messages.create_channel answered without an id: ${JSON.stringify(out)}`)
    channelNames.set(id, full)
    current.add(id)
    return id
  }
  const dm = async (by: Person, with_: string[]): Promise<string> => {
    const out = await run<{ conversation?: { id: string }; id?: string }>(by, 'messages.open_dm', { user_ids: with_ })
    const id = out.conversation?.id ?? out.id
    if (typeof id !== 'string') throw new Error(`messages.open_dm answered without an id: ${JSON.stringify(out)}`)
    current.add(id)
    return id
  }
  const post = async (by: Pick<Person, 'id' | 'role'>, conversationId: string, body: string, parentId?: string): Promise<string> => {
    const out = await run<{ message?: { id: string } }>(by, 'messages.post', { conversation_id: conversationId, body, ...(parentId ? { parent_id: parentId } : {}) })
    if (typeof out.message?.id !== 'string') throw new Error(`messages.post answered without the message: ${JSON.stringify(out)}`)
    return out.message.id
  }
  /** The thread (root first), as stored. */
  const thread = async (rootId: string) =>
    (await operator`
      select author_id, body from mod_messages.messages
      where (id = ${rootId} or parent_id = ${rootId}) and deleted_at is null
      order by created_at, id`).map((r) => ({ authorId: r.author_id as string, body: r.body as string }))

  // ── the co-worker turns, started as boot starts them ─────────────────────────────────────────
  type Definition = { manifest: unknown; tools: (ctx: unknown) => unknown; start?: (ctx: unknown) => void; stop?: () => void }
  const definition = (await loadOfficialDefinition('coworkers')) as unknown as Definition
  if (!definition.start || !definition.stop) throw new Error('events-fixtures: the coworkers bundle has no start/stop')
  const host = globalThis as { __eeCoworkerTurns?: TurnsHandle }
  let handle: TurnsHandle | null = null
  const provisioned = await databases.provision('coworkers')
  const coworkersDb = () => databases.sql(provisioned)
  /**
   * The context the module host gives the coworkers module (its module database: mod_coworkers),
   * with one difference: the host's co-worker identity lists only this run's co-workers (those it
   * made, and those its people made with coworkers.create), as a fresh company would have. The
   * shared test database keeps every other run's co-workers, enabled; the started turns would
   * listen as each of them (a frame per co-worker per message, in every spec process at once) and
   * route to them. Everything else is the host's (officialSdkAgentRuntime).
   */
  const ours = (p: { userId: string; createdBy: string }) => people.includes(p.userId) || people.includes(p.createdBy)
  const coworkersCtx = () => {
    const base = { ...officialModuleContext(kernel), db: coworkersDb, ...officialSdkServices('coworkers', kernel, coworkersDb) }
    const host = base.agentRuntime
    return {
      ...base,
      agentRuntime: { ...host, identity: { ...host.identity, listProfiles: async () => (await host.identity.listProfiles()).filter(ours) } },
    }
  }
  // Bound as the module's context (tools(ctx) binds it, as at registration): its tools, ports and turns read it.
  await definition.tools(coworkersCtx())
  /** Runs `def`.start(ctx) and waits for the turns handle it keeps on globalThis (20 s, then fails loud). */
  const startOf = async (def: Definition, ctx: unknown): Promise<TurnsHandle> => {
    const before = host.__eeCoworkerTurns
    def.start!(ctx)
    const deadline = Date.now() + 20_000
    while (!host.__eeCoworkerTurns || host.__eeCoworkerTurns === before) {
      if (Date.now() > deadline) throw new Error('events-fixtures: the coworkers bundle did not start its turns within 20 s')
      await new Promise((r) => setTimeout(r, 25))
    }
    return host.__eeCoworkerTurns
  }
  const start = async (): Promise<TurnsHandle> => {
    handle = await startOf(definition, coworkersCtx())
    return handle
  }
  /**
   * A second app process: a second instance of the same signed bundle (its own module state: its
   * own turns, trigger listener and event router) bound to the same kernel, database and Messages
   * hub. Its tick is not provided (one process provides the rhythms' tick) and the first process's
   * turns keep running. stop() stops only this one.
   */
  const secondProcess = async (): Promise<{ handle: TurnsHandle; stop(): void }> => {
    const first = turnsHandle()
    const { lockedBundleDir, readModulesLock } = await import('../../../../scripts/modules-lock-file.mjs')
    const entry = readModulesLock().find((e: { id: string }) => e.id === 'coworkers')
    if (!entry) throw new Error('events-fixtures: modules.lock.json pins no coworkers bundle')
    const { pathToFileURL } = await import('node:url')
    const { join } = await import('node:path')
    const href = `${pathToFileURL(join(lockedBundleDir(entry), 'server.mjs')).href}?process=2`
    const second = ((await import(/* @vite-ignore */ href)) as { default: Definition }).default
    if (second === definition) throw new Error('events-fixtures: the second process got the first bundle instance')
    const ctx = coworkersCtx() as Record<string, unknown> & { hub: { background: Record<string, unknown> } }
    const ctx2 = { ...ctx, hub: { ...ctx.hub, background: { ...ctx.hub.background, provideTick: () => () => {} } } }
    // Its own context bound (tools(ctx) binds it, as the loader's registration does).
    await second.tools(ctx2)
    // Its start stops whatever turns globalThis names: name none while it starts, then name the first again.
    host.__eeCoworkerTurns = undefined
    let other: TurnsHandle
    try {
      other = await startOf(second, ctx2)
    } finally {
      host.__eeCoworkerTurns = first
    }
    return {
      handle: other,
      stop: () => {
        // The second instance's stop() stops the turns globalThis names: point it at its own.
        host.__eeCoworkerTurns = other
        second.stop!()
        host.__eeCoworkerTurns = first
      },
    }
  }
  const stop = () => {
    definition.stop!()
    handle = null
  }
  const turnsHandle = (): TurnsHandle => {
    if (!handle) throw new Error('events-fixtures: the co-worker turns are not started')
    return handle
  }

  /** Messages' live hub of this process (port messages.live): what the trigger listener hears. */
  type Hub = { dispatch(id: number): Promise<void> }
  const hub = async (): Promise<Hub> => (await getPort<{ hub(): Promise<Hub> }>('messages.live')).hub()
  /**
   * Messages' NOTIFY reaches the hub on its own time, and the hub builds one frame per listener
   * (every enabled co-worker in the database) before the next: the harness watches the hub's
   * dispatches (wrapping this one hub object's dispatch) so settle() knows when every event
   * committed so far has reached the listeners. After close() the hub dispatches nothing more
   * (the shared database's other runs keep notifying).
   */
  const watch = { pending: new Set<Promise<void>>(), started: 0, maxId: 0, closed: false }
  {
    const live = await hub()
    const dispatch = live.dispatch.bind(live)
    live.dispatch = (id: number) => {
      if (watch.closed) return Promise.resolve()
      watch.started += 1
      const p = dispatch(id).finally(() => {
        watch.pending.delete(p)
        watch.maxId = Math.max(watch.maxId, id)
      })
      watch.pending.add(p)
      return p
    }
  }

  /** Rows of this harness's co-workers' runs, oldest first. */
  const runs = async (coworkerIds: string[] = people) =>
    (await operator`
      select * from mod_coworkers.coworker_run where coworker_user_id in ${operator(coworkerIds)} order by triggered_at, id`).map((r) => ({
      id: r.id as string,
      coworkerUserId: r.coworker_user_id as string,
      triggerKind: r.trigger_kind as string,
      conversationId: r.conversation_id as string | null,
      threadRootId: r.thread_root_id as string | null,
      triggerMessageId: r.trigger_message_id as string | null,
      requestedByUserId: r.requested_by_user_id as string | null,
      triggerKey: r.trigger_key as string | null,
      status: r.status as string,
      stopReason: r.stop_reason as string | null,
      error: r.error as string | null,
      matterId: r.matter_id as string | null,
    }))
  /**
   * These co-workers' runs in this test's conversations, an event run by the message it is about (it
   * runs in the direct message with the person the co-worker answers to). Other spec processes'
   * messages in public channels reach this process's turns too, which are not this test's.
   */
  const runsHere = async (coworkerIds: string[]) => {
    const heard = new Set(
      (await operator`select id from mod_messages.messages where conversation_id = any(${[...current]}::uuid[])`).map((r) => `event:channel_message:${r.id as string}`),
    )
    return (await runs(coworkerIds)).filter((r) => (r.triggerKind === 'event' ? heard.has(r.triggerKey!) : r.conversationId !== null && current.has(r.conversationId)))
  }
  /** What these co-workers noticed (coworker_matter), oldest first. */
  const matters = async (coworkerIds: string[]) =>
    (await operator`select * from mod_coworkers.coworker_matter where coworker_user_id in ${operator(coworkerIds)} order by created_at, id`).map((r) => ({
      id: r.id as string,
      coworkerUserId: r.coworker_user_id as string,
      kind: r.kind as string,
      subjectId: r.subject_id as string,
      status: r.status as string,
      toldTo: r.told_to as string | null,
      toldText: r.told_text as string | null,
      heldText: r.held_text as string | null,
      heldUntil: r.held_until as Date | null,
    }))
  /** The direct message of a co-worker and a person as the person reads it (without opening one), oldest first. */
  const dmWith = async (p: Person, cw: Coworker) => {
    const rows = await operator`
      select m.author_id, m.body from mod_messages.messages m
      join mod_messages.message_conversations c on c.id = m.conversation_id and c.kind = 'dm'
      where m.deleted_at is null
        and exists (select 1 from mod_messages.message_conversation_members x where x.conversation_id = c.id and x.user_id = ${p.id})
        and exists (select 1 from mod_messages.message_conversation_members x where x.conversation_id = c.id and x.user_id = ${cw.id})
      order by m.created_at, m.id`
    return rows.map((r) => ({ authorId: r.author_id as string, body: r.body as string }))
  }
  const notices = async (runIds: string[]) =>
    runIds.length === 0 ? [] : (await operator`select run_id, user_id from mod_coworkers.coworker_run_notice where run_id in ${operator(runIds)}`).map((r) => ({ runId: r.run_id as string, userId: r.user_id as string }))

  /** The coworkers.event_tell rows of the decision log these co-workers asked for (decisions.log as `reader`), newest first. */
  const tellDecisions = async (reader: Pick<Person, 'id' | 'role'>, coworkerIds: string[]) =>
    (await run<{ decisions: DecisionLogEntry[] }>(reader, 'decisions.log', { kind: 'coworkers.event_tell', limit: 200 })).decisions.filter((d) => coworkerIds.includes(d.requestedBy!))
  /** coworkers.event_mine rows of the decision log about these co-workers in this test's conversations (decisions.log as `reader`), oldest first. */
  const decisions = async (reader: Pick<Person, 'id' | 'role'>, subjectIds: string[]) => {
    const rows: DecisionLogEntry[] = []
    for (const id of subjectIds) {
      const out = await run<{ decisions: DecisionLogEntry[] }>(reader, 'decisions.log', { kind: 'coworkers.event_mine', subject_user_id: id, limit: 200 })
      rows.push(...out.decisions.filter((d) => current.has(d.input.conversationId as string)))
    }
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || subjectIds.indexOf(a.subjectUserId!) - subjectIds.indexOf(b.subjectUserId!))
  }
  /** The event routes of these authors' messages, oldest first. */
  const routes = async (authorIds: string[]) =>
    (await operator`select * from mod_coworkers.coworker_event_route where author_user_id in ${operator(authorIds)} order by created_at, id`).map((r) => ({
      id: r.id as string,
      eventId: r.event_id as string,
      conversationId: r.conversation_id as string | null,
      authorUserId: r.author_user_id as string,
      outcome: r.outcome as string,
      candidates: r.candidates as number,
      questions: r.questions as number,
      error: r.error as string | null,
    }))
  /** These co-workers' event observations in this test's conversations, oldest first. */
  const observations = async (coworkerIds: string[]) =>
    (
      await operator`
        select * from mod_coworkers.coworker_event_observation
        where coworker_user_id in ${operator(coworkerIds)} and conversation_id = any(${[...current]}::uuid[])
        order by created_at, coworker_user_id`
    ).map((r) => ({
      id: r.id as string,
      coworkerUserId: r.coworker_user_id as string,
      eventId: r.event_id as string,
      outcome: r.outcome as string,
      decisionId: r.decision_id as string | null,
      runId: r.run_id as string | null,
      routeId: r.route_id as string | null,
      error: r.error as string | null,
    }))

  /** A model call's cost on `userId`'s ledger today (the gateway's cost log, which the daily caps read). */
  const spend = async (userId: string, usd: number) => {
    await operator`
      insert into activity_call_log (user_id, provider, operation, base_cost_usd, markup_usd, total_cost_usd)
      values (${userId}, 'events-fixtures', 'spec.spend', ${String(usd)}, '0', ${String(usd)})`
  }
  /** Cost-log rows per user among these (gateway calls billed to them). */
  const costRows = async (userIds: string[]) =>
    (await operator`
      select user_id, count(*)::int as n from activity_call_log
      where user_id in ${operator(userIds)} and provider <> 'events-fixtures' group by user_id order by user_id`).map((r) => ({ userId: r.user_id as string, n: r.n as number }))

  /**
   * A co-worker's event observations of the last hour by outcome, over every conversation: what
   * coworkers.event_subscriptions_get counts (other spec processes' messages in public channels
   * included, which observations() leaves out).
   */
  const lastHourCounts = async (coworkerId: string) =>
    Object.fromEntries(
      (
        await operator`
          select outcome, count(*)::int as n from mod_coworkers.coworker_event_observation
          where coworker_user_id = ${coworkerId} and created_at >= now() - interval '1 hour' group by outcome`
      ).map((r) => [r.outcome as string, r.n as number]),
    ) as Record<string, number>

  /** Waits until every run of these co-workers is finished and the turns and the event router are idle (fails loud after 20 s). */
  const settle = async () => {
    const deadline = Date.now() + 20_000
    const [{ max }] = await operator`select coalesce(max(id), 0)::int as max from mod_messages.message_events`
    const quiet = async () => {
      await Promise.allSettled([...watch.pending])
      const t = turnsHandle()
      await t.events?.idle()
      await t.turns.idle()
    }
    for (;;) {
      if (Date.now() > deadline) throw new Error(`events-fixtures: the co-worker turns did not settle (events dispatched through ${watch.maxId} of ${max})`)
      await new Promise((r) => setTimeout(r, 50))
      if (watch.maxId < (max as number)) continue
      const before = watch.started
      await quiet()
      const open = (await runs()).filter((r) => r.status === 'queued' || r.status === 'running')
      if (open.length > 0 || watch.started !== before || watch.pending.size > 0) continue
      // Nothing moved for a while: a reply's own NOTIFY would have started a dispatch by now.
      await new Promise((r) => setTimeout(r, 200))
      if (watch.started !== before || watch.pending.size > 0) continue
      await quiet()
      if ((await runs()).every((r) => r.status !== 'queued' && r.status !== 'running') && watch.started === before) return
    }
  }

  const close = async () => {
    if (handle) stop()
    watch.closed = true
    await Promise.allSettled([...watch.pending])
    await new Promise((resolve) => server.close(resolve))
    sw.decision = null
    await reset()
    if (people.length) {
      for (const table of ['coworker_matter', 'coworker_wait']) await operator`delete from ${operator(`mod_coworkers.${table}`)} where coworker_user_id in ${operator(people)}`
      await operator`delete from "user" where id in ${operator(people)}`
    }
    await closePools()
    await operator.end()
    clearAgentRuntime()
  }

  return {
    tag,
    kernel,
    definition,
    /** The coworkers bundle's tools as its tools(ctx) makes them (the module host's context). */
    toolsOf: async () => (await definition.tools(coworkersCtx())) as ToolDescriptor[],
    secondProcess,
    reset,
    switches: sw,
    /** The company's approval mode for the gated tools (ask | reasonable | allow_all). */
    setMode: (mode: ApprovalMode) => approvalMode.set(mode, 'events-fixtures'),
    /** A registered tool's descriptor (fails loud on an unknown name). */
    tool: (name: string) => {
      const t = kernel.registry.get(name)
      if (!t) throw new Error(`events-fixtures: no tool ${name} is registered`)
      return t
    },
    approvals,
    operator,
    clef,
    calls,
    turns,
    loads: () => loads,
    person,
    coworker,
    /** A user a tool made (coworkers.create): settle() waits on its runs and close() removes it. */
    track: (id: string) => {
      people.push(id)
    },
    run,
    approved,
    asCoworker,
    channel,
    channelName,
    dm,
    post,
    thread,
    start,
    stop,
    handle: turnsHandle,
    hub,
    /** How many events Messages' hub of this process has dispatched so far. */
    dispatched: () => watch.started,
    runs,
    runsHere,
    matters,
    dmWith,
    notices,
    decisions,
    tellDecisions,
    /** The decision model's calls about this test's conversations (their state names the channel). */
    clefRequests: () => clef.requests.filter((r) => [...current].some((id) => channelNames.has(id) && r.state.includes(`#${channelNames.get(id)}`))),
    spend,
    costRows,
    routes,
    observations,
    lastHourCounts,
    settle,
    close,
  }
}
