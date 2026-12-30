import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import postgres from 'postgres'
import type { AgentConfig, CoworkerSource } from '$lib/kernel/agent'
import { InMemoryApprovalModeStore, InMemoryApprovalStore } from '$lib/kernel/approvals'
import { registerAdminTools } from '$lib/kernel/admin-bootstrap'
import { KernelError } from '$lib/kernel/errors'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import { coworkerPrincipal } from '$lib/kernel/principals'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { registerModuleTools } from '$lib/kernel/wiring'
import { officialModuleContext } from '$lib/module-host/context'
import { officialSdkServices } from '$lib/module-host/official-sdk'
import { bindPortActivations, clearPorts, getPort, providePort } from '$lib/module-host/ports'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { sharedTestDriveStore } from '$lib/server/drive-files/test-store'
import { livePrincipalScope } from '$lib/server/kernel/principal-scope'
import { specModuleDatabases } from './spec-module-databases'
import { buildKernel, type WiredKernel } from '../../../../modules/index'
import { lockedBundleDir, readModulesLock } from '../../../../scripts/modules-lock-file.mjs'

/**
 * The co-worker turns on the test database, as the core's specs drive them since the co-workers and
 * Messages modules ship from their own repos (modules.lock.json; hikaru90/ee-mod-coworkers and
 * ee-mod-messages): their verified bundles — of which only the definition (manifest, tools(ctx),
 * ports(ctx), start/stop) is importable — registered on a core kernel (the real KernelRegistry with
 * the core's tasks.* tools, approvals and the live principal scope), with the context the module
 * host gives them. The turns run as at boot: the co-workers bundle's start(ctx) starts them (the
 * Messages trigger listener, the coworker_run queue, its notices; the handle at
 * globalThis.__eeCoworkerTurns). Every piece is real — Postgres Messages and its LISTEN hub, the
 * core's assigned tasks, the access contract — except what the spec puts into ctx.agentRuntime: the
 * agent runtime itself (a scripted one recording what each turn carried, or a spec's own real
 * AgentRuntime), and optionally the AI source, the company context and a trace's cost.
 *
 * The people (Olga, Bea, Carl; members) and the co-workers (Marketing and GTM, made through
 * coworkers.create, approved by an admin, reporting to Olga — their accountable human) are tagged per
 * run; a person's handle is their tagged one-word name (`@olga<tag>`), a co-worker's its slug.
 * One per spec file: the bundle's turns are one per process.
 */

export type DispatchCall = { agentId: string; sessionId: string; input: string; system: string; modelId: string | undefined; requestedBy?: string }

export type Script = (call: DispatchCall, n: number) => string | Promise<string>

type Runtime = {
  loadAgents(source: CoworkerSource): Promise<{ registered: string[]; replaced: string[]; unregistered: string[] }>
  dispatchAsAgent(agentId: string, sessionId: string, input: string, sinks: undefined, options: { requestedBy?: string }): Promise<string>
}

/** The co-worker turns' handle (CoworkerTurnsHandle in hikaru90/ee-mod-coworkers), as these specs use it. */
export type TurnsHandle = {
  reload(): Promise<void>
  stop(): void
  turns: { idle(): Promise<void>; resume(): Promise<void>; work(runId: string): Promise<void> }
}

export type Person = { id: string; name: string; handle: string }
export type Coworker = { id: string; name: string; slug: string; agentId: string; title: string | null; modelId: string }

export type RunRow = {
  id: string
  coworkerUserId: string
  triggerKind: string
  conversationId: string | null
  threadRootId: string | null
  triggerMessageId: string | null
  requestedByUserId: string | null
  status: string
  stopReason: string | null
  costUsd: number
  triggeredAt: Date
  startedAt: Date | null
  heartbeatAt: Date | null
  error: string | null
  rhythmId: string | null
  taskId: string | null
  triggerKey: string | null
  delegationChain: string[]
}

type ModuleDefinition = {
  manifest: { id: string }
  tools: (ctx: unknown) => unknown[] | Promise<unknown[]>
  ports?: (ctx: unknown) => Record<string, unknown> | Promise<Record<string, unknown>>
  start?: (ctx: unknown) => void
  stop?: () => void
}

export type TurnsFixtureOptions = {
  /**
   * The agent runtime the turns run on. Default: a scripted one — it loads the co-workers' agent
   * configs and, per turn, runs the agent's own instructions (its system prompt, as itself) and
   * answers with `script` (fx.script), recording every call (fx.calls). A spec may give its own
   * (e.g. the core AgentRuntime on the DurableLoopEngine with a mock gateway).
   */
  runtime?: (kernel: WiredKernel) => Promise<Runtime>
  /** Each run's cost from the cost map (fx.costs, by co-worker) instead of the cost log. */
  scriptedCosts?: boolean
  /** The company's name, profile and voice the prompts carry, instead of the founding interview's. */
  company?: { name: string; profile: string | null; brandVoice: string | null }
  /**
   * App processes sharing the one database queue (default 1): each further one is another instance
   * of the co-workers bundle (its own module state), with its own turns, listener and tick on the
   * same kernel and runtime factory — as a second app slot runs them.
   */
  processes?: number
  /**
   * This spec runs the rhythms' tick (fx.tick), which takes every due rhythm in the table: only one
   * such spec file at a time (an advisory lock until tearDown), or each would meet the other's.
   */
  rhythms?: boolean
}

const ROW_COLUMNS = `id, coworker_user_id, trigger_kind, conversation_id, thread_root_id, trigger_message_id, requested_by_user_id, status,
  stop_reason, cost_usd, triggered_at, started_at, heartbeat_at, error, rhythm_id, task_id, trigger_key, delegation_chain`

const toRow = (r: Record<string, unknown>): RunRow => ({
  id: r.id as string,
  coworkerUserId: r.coworker_user_id as string,
  triggerKind: r.trigger_kind as string,
  conversationId: (r.conversation_id as string | null) ?? null,
  threadRootId: (r.thread_root_id as string | null) ?? null,
  triggerMessageId: (r.trigger_message_id as string | null) ?? null,
  requestedByUserId: (r.requested_by_user_id as string | null) ?? null,
  status: r.status as string,
  stopReason: (r.stop_reason as string | null) ?? null,
  costUsd: Number(r.cost_usd),
  triggeredAt: r.triggered_at as Date,
  startedAt: (r.started_at as Date | null) ?? null,
  heartbeatAt: (r.heartbeat_at as Date | null) ?? null,
  error: (r.error as string | null) ?? null,
  rhythmId: (r.rhythm_id as string | null) ?? null,
  taskId: (r.task_id as string | null) ?? null,
  triggerKey: (r.trigger_key as string | null) ?? null,
  delegationChain: (r.delegation_chain as string[]) ?? [],
})

export async function setUpTurnsFixture(opts: TurnsFixtureOptions = {}) {
  const DATABASE_URL = process.env.DATABASE_URL?.trim()
  if (!DATABASE_URL) throw new Error('coworkers test-fixtures: DATABASE_URL is not set (npm run db:up)')
  // Messages' live deps open the Drive (attachments); these specs never attach a file.
  process.env.DRIVE_STORAGE_DIR ??= sharedTestDriveStore()
  const rhythmsLock = opts.rhythms ? postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} }) : null
  if (rhythmsLock) await rhythmsLock`select pg_advisory_lock(hashtext('ee-spec-coworker-rhythms'))`
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const sql = postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} })

  // ── the people ──
  const person = (first: string): Person => ({ id: `${first}_${tag}`, name: `${first[0]!.toUpperCase()}${first.slice(1)}${tag}`, handle: `${first}${tag}` })
  const olga = person('olga')
  const bea = person('bea')
  const carl = person('carl')
  const admin = person('boss')
  const people = [olga, bea, carl, admin]
  for (const p of people) {
    await sql`
      insert into "user" (id, name, email, email_verified, onboarding_completed, role)
      values (${p.id}, ${p.name}, ${`${p.handle}@test.local`}, true, true, ${p === admin ? 'admin' : 'member'})`
  }

  // ── the core kernel and the two bundles ──
  const kernel = buildKernel({
    activations: new InMemoryActivationStore(),
    eventSink: new InMemoryEventSink(),
    approvalStore: new InMemoryApprovalStore(),
    approvalMode: new InMemoryApprovalModeStore('ask'),
    vcsCommitter: null,
    principalScope: livePrincipalScope,
  })
  await registerAdminTools(kernel)
  for (const id of ['memory', 'messages', 'coworkers']) await kernel.activations.set(id, true)

  // What a spec changes while the fixture runs.
  const state = {
    script: (() => {
      throw new Error('coworkers test-fixtures: no script set (fx.script = …)')
    }) as Script,
    aiSource: 'byok' as 'byok' | 'eigeninference',
  }
  const calls: DispatchCall[] = []
  /** Each run's cost by co-worker id (opts.scriptedCosts). */
  const costs = new Map<string, number>()
  let loads = 0
  const coworkers: Coworker[] = []
  const ours = (agentId: string) => coworkers.some((c) => c.agentId === agentId)

  const scripted = async (): Promise<Runtime> => {
    let configs: AgentConfig[] = []
    return {
      loadAgents: async (source) => {
        loads += 1
        configs = await source.listAgentConfigs()
        return { registered: configs.map((c) => c.id), replaced: [], unregistered: [] }
      },
      dispatchAsAgent: async (agentId, sessionId, input, _sinks, options) => {
        // Another spec's co-worker (the shared test database) is not this fixture's to answer.
        if (!ours(agentId)) throw new Error(`coworkers test-fixtures: ${agentId} is not one of this fixture's co-workers`)
        const config = configs.find((c) => c.id === agentId)
        if (!config || config.actsAs === 'person' || config.instructions === 'engine-default') throw new Error(`unknown co-worker agent ${agentId}`)
        const principal = await config.actsAs.principalFor({ agentId, sessionId })
        const system = await config.instructions({ agentId, sessionId, principal, input })
        const call: DispatchCall = { agentId, sessionId, input, system, modelId: config.modelId, ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}) }
        calls.push(call)
        return state.script(call, calls.length)
      },
    }
  }
  const runtime = opts.runtime ? await opts.runtime(kernel) : await scripted()

  const ticks: Array<() => Promise<void>> = []
  // Messages' and the co-workers' tables, as the loader gives them: their own module databases.
  const { databases, alone, ready, closePools } = await specModuleDatabases(DATABASE_URL)
  const schemas = await alone(async () => ({ messages: await ready('messages'), coworkers: await ready('coworkers') }))
  const contextFor = (id: string) => {
    const db = () => databases.sql(schemas[id as keyof typeof schemas])
    const base = { ...officialModuleContext(kernel), db, ...officialSdkServices(id, kernel, db) } as Record<string, unknown> & {
      agentRuntime: Record<string, unknown>
      hub: Record<string, unknown> & { background: Record<string, unknown> }
    }
    if (id !== 'coworkers') return base
    const decisions = (base as unknown as { decisions: Record<string, unknown> }).decisions
    const identity = base.agentRuntime.identity as { listProfiles(): Promise<Array<{ slug: string }>> }
    return {
      ...base,
      // Clef (coworkers.reply_due) finds that every message here calls for a reply; another question fails loud.
      decisions: {
        ...decisions,
        decide: async (kind: { id: string }) => {
          if (kind.id !== 'coworkers.reply_due') throw new Error(`coworkers test-fixtures: no answer to ${kind.id}`)
          return { outcome: 'decided', choice: 'reply' }
        },
      },
      agentRuntime: {
        ...base.agentRuntime,
        // This company's co-workers are this run's (their slugs carry the tag): the shared test
        // database holds other specs' co-workers too, which these turns must neither hear as nor run.
        identity: { ...identity, listProfiles: async () => (await identity.listProfiles()).filter((p) => p.slug.includes(tag)) },
        runtime: async () => runtime,
        // No other official module loads here: Messages is registered before start().
        modulesReady: async () => {},
        onShutdown: () => () => {},
        aiSource: async () => state.aiSource,
        ...(opts.scriptedCosts ? { traceCostUsd: async (agentUserId: string) => String(costs.get(agentUserId) ?? 0) } : {}),
        ...(opts.company ? { companyContext: async () => opts.company } : {}),
      },
      // The job queue's tick (the rhythms' due slots): the spec runs it (fx.tick).
      hub: {
        ...base.hub,
        background: {
          ...base.hub.background,
          provideTick: (fn: () => Promise<void>) => {
            ticks.push(fn)
            return () => ticks.splice(ticks.indexOf(fn), 1)
          },
        },
      },
    }
  }
  const definitions: Record<string, ModuleDefinition> = {}
  for (const id of ['messages', 'coworkers']) {
    const definition = (await loadOfficialDefinition(id)) as unknown as ModuleDefinition
    const ctx = contextFor(id)
    kernel.modules.registerOfficialModule(definition.manifest as never)
    registerModuleTools(kernel.registry, kernel.modules, (await definition.tools(ctx)) as ToolDescriptor[], { removable: true })
    for (const [name, impl] of Object.entries((await definition.ports?.(ctx)) ?? {})) providePort(name, impl, id)
    definitions[id] = definition
  }
  // After the kernel bound its activations: every port's provider is on.
  bindPortActivations({ get: async () => true })

  // ── acting as a person or a co-worker, through the registry ──
  const { withDbUser } = await import('$lib/server/db')
  const roleOf = (userId: string) => (userId === admin.id ? ['admin'] : ['member'])
  const once = async <T>(userId: string, tool: string, input: Record<string, unknown>): Promise<T> =>
    (await withDbUser(userId, () =>
      kernel.registry.execute(tool, input, { principal: { id: userId, kind: 'human', roles: roleOf(userId) }, requestId: randomUUID() }),
    )) as T
  /** Runs registry tool `tool` as the member `userId`; a gated call is approved by the admin (kernel.approvals_decide) and runs again. */
  const asPerson = async <T = Record<string, unknown>>(userId: string, tool: string, input: Record<string, unknown>): Promise<T> => {
    try {
      return await once<T>(userId, tool, input)
    } catch (err) {
      const approvalId = err instanceof KernelError && err.code === 'approval_required' ? err.details?.approvalId : undefined
      if (typeof approvalId !== 'string') throw err
      await once(admin.id, 'kernel.approvals_decide', { approval_id: approvalId, decision: 'approved' })
      return once<T>(userId, tool, input)
    }
  }
  const coworkerCtx = (id: string): ToolContext => ({ principal: coworkerPrincipal(id, `coworker-${id}`), requestId: randomUUID() })
  /** Runs registry tool `tool` as the co-worker `id` (what its turn's tool call does). */
  const asCoworker = async <T = Record<string, unknown>>(id: string, tool: string, input: Record<string, unknown>): Promise<T> =>
    (await kernel.registry.execute(tool, input, coworkerCtx(id))) as T

  // ── the co-workers: made through coworkers.create, reporting to Olga ──
  /** Makes a co-worker from a template through coworkers.create (approved by the admin), reporting to Olga. */
  const addCoworker = async (templateId: string, label: string): Promise<Coworker> => {
    const view = await asPerson<{ id: string; name: string; slug: string; agentId: string; title: string | null; modelId: string }>(admin.id, 'coworkers.create', {
      template_id: templateId,
      name: `${label}${tag}`,
      model_id: 'mistralai/mistral-large-4-0',
      daily_cap_usd: 5,
      reports_to_user_id: olga.id,
    })
    const c = { id: view.id, name: view.name, slug: view.slug, agentId: view.agentId, title: view.title, modelId: view.modelId }
    coworkers.push(c)
    return c
  }
  const mkt = await addCoworker('marketing-manager', 'Marketing')
  const gtm = await addCoworker('go-to-market-manager', 'GTM')

  // ── the turns, started as at boot ──
  const host = globalThis as { __eeCoworkerTurns?: TurnsHandle }
  const before = host.__eeCoworkerTurns
  definitions.coworkers!.start!(contextFor('coworkers'))
  const deadline = Date.now() + 30_000
  while (!host.__eeCoworkerTurns || host.__eeCoworkerTurns === before) {
    if (Date.now() > deadline) throw new Error('coworkers test-fixtures: the coworkers bundle did not start its turns within 30 s (see the [coworkers] log)')
    await new Promise((r) => setTimeout(r, 50))
  }
  const handle = host.__eeCoworkerTurns
  const handles: TurnsHandle[] = [handle]
  const extraStops: Array<() => void> = []
  const processPools: postgres.Sql[] = []
  for (let i = 2; i <= (opts.processes ?? 1); i++) {
    // Another process: the bundles evaluated again (their own module state), its own runtime, its own
    // Messages hub (its own LISTEN) and typing board, which its co-worker turns follow (messages.live).
    const again = async (id: string) => {
      const entry = readModulesLock().find((e: { id: string }) => e.id === id)
      if (!entry) throw new Error(`coworkers test-fixtures: modules.lock.json pins no ${id} bundle`)
      const url = `${pathToFileURL(join(lockedBundleDir(entry), 'server.mjs')).href}?process=${i}`
      return ((await import(/* @vite-ignore */ url)) as { default: ModuleDefinition }).default
    }
    const messages = await again('messages')
    // Its own connections too (its LISTEN among them), as another process has.
    const processSql = postgres(DATABASE_URL, { max: 2, prepare: false, onnotice: () => {}, connection: { search_path: schemas.messages.name } })
    processPools.push(processSql)
    const messagesBase = contextFor('messages') as unknown as Record<string, unknown> & { data: Record<string, unknown> }
    const messagesCtx = { ...messagesBase, db: () => processSql, data: { ...messagesBase.data, db: () => processSql } }
    await messages.tools(messagesCtx)
    const live = ((await messages.ports?.(messagesCtx)) ?? {})['messages.live']
    if (!live) throw new Error('coworkers test-fixtures: the messages bundle provides no messages.live port')
    const definition = await again('coworkers')
    const processRuntime = opts.runtime ? await opts.runtime(kernel) : runtime
    const base = contextFor('coworkers') as unknown as Record<string, unknown> & { agentRuntime: Record<string, unknown>; ports: { get(name: string): Promise<unknown> } }
    const ctx = {
      ...base,
      agentRuntime: { ...base.agentRuntime, runtime: async () => processRuntime },
      ports: { ...base.ports, get: async (name: string) => (name === 'messages.live' ? live : base.ports.get(name)) },
    }
    await definition.tools(ctx)
    // Each process keeps its turns on its own globalThis: this one's are taken off this process's.
    host.__eeCoworkerTurns = undefined
    definition.start!(ctx)
    const started = (): TurnsHandle | undefined => host.__eeCoworkerTurns
    const until = Date.now() + 30_000
    let other = started()
    while (!other) {
      if (Date.now() > until) throw new Error(`coworkers test-fixtures: process ${i}'s coworkers bundle did not start its turns within 30 s`)
      await new Promise((r) => setTimeout(r, 50))
      other = started()
    }
    host.__eeCoworkerTurns = handle
    handles.push(other)
    extraStops.push(() => other.stop())
  }
  const conversations: string[] = []
  let channels = 0

  // ── reading what happened ──
  const ids = () => coworkers.map((c) => c.id)
  const runs = async (): Promise<RunRow[]> =>
    (await sql.unsafe(`select ${ROW_COLUMNS} from mod_coworkers.coworker_run where coworker_user_id = any($1) order by triggered_at, id`, [ids()])).map(toRow)
  /** The runs made after `mark` (fx.mark()). */
  const runsSince = async (mark: Set<string>) => (await runs()).filter((r) => !mark.has(r.id))
  const mark = async () => new Set((await runs()).map((r) => r.id))
  const notices = async (runIds?: string[]) => {
    const rows = await sql`
      select n.run_id, n.user_id from mod_coworkers.coworker_run_notice n join mod_coworkers.coworker_run r on r.id = n.run_id
      where r.coworker_user_id = any(${ids()}) order by n.user_id`
    return rows.filter((n) => !runIds || runIds.includes(n.run_id as string)).map((n) => ({ runId: n.run_id as string, userId: n.user_id as string }))
  }

  /**
   * Settles every queued turn, the ones their own replies triggered included (LISTEN delivers
   * asynchronously): no run open and nothing new for a while — and with `runs`, at least that many
   * runs made since `since` (a mark), for a delivery slower than the quiet window.
   */
  const settle = async (opts2: { since?: Set<string>; runs?: number; timeoutMs?: number } = {}) => {
    const timeoutMs = opts2.timeoutMs ?? 45_000
    const enough = (rows: RunRow[]) => !opts2.runs || rows.filter((r) => !opts2.since?.has(r.id)).length >= opts2.runs
    // performance.now(): a spec may fake Date (the rhythms' schedule).
    const end = performance.now() + timeoutMs
    let quiet = 0
    let last = ''
    for (;;) {
      await Promise.all(handles.map((h) => h.turns.idle()))
      const rows = await runs()
      const key = rows.map((r) => `${r.id}:${r.status}`).join(',')
      const open = rows.some((r) => r.status === 'queued' || r.status === 'running')
      quiet = !open && key === last && enough(rows) ? quiet + 1 : 0
      last = key
      if (quiet >= 12) return rows
      if (performance.now() > end) throw new Error(`the co-worker turns did not settle: ${JSON.stringify(rows.map((r) => [r.status, r.stopReason, r.error]))}`)
      await new Promise((r) => setTimeout(r, 100))
    }
  }

  const channel = async (by: string, name: string, opts2: { private?: boolean; userIds?: string[] } = {}) => {
    // Channel names are unique company-wide: the run's tag and a counter keep each spec's own.
    const full = `${name}-${tag}-${++channels}`
    // By default private to this run's people and co-workers: other spec files' co-workers on the
    // shared test database (their event subscriptions react to any channel they may read) never see it.
    const own = opts2.private === undefined && !opts2.userIds
    // Its co-workers still in the company (a removed one is no member any more).
    const present = own ? (await sql`select user_id from coworker_profile where user_id = any(${ids()}) and removed_at is null`).map((r) => r.user_id as string) : []
    const out = await asPerson<{ conversation: { id: string } }>(by, 'messages.create_channel', {
      name: full,
      private: own ? true : (opts2.private ?? false),
      ...(own ? { user_ids: [...people.map((p) => p.id), ...present].filter((id) => id !== by) } : opts2.userIds ? { user_ids: opts2.userIds } : {}),
    })
    conversations.push(out.conversation.id)
    return { id: out.conversation.id, name: full }
  }
  const post = async (by: string, conversationId: string, body: string, parentId?: string) =>
    (
      await asPerson<{ message: { id: string; createdAt: string } }>(by, 'messages.post', {
        conversation_id: conversationId,
        body,
        ...(parentId ? { parent_id: parentId } : {}),
      })
    ).message
  const thread = async (rootId: string, reader = olga.id) => {
    const { parent, replies } = await asPerson<{ parent: { authorId: string; body: string }; replies: Array<{ authorId: string; body: string }> }>(
      reader,
      'messages.thread',
      { message_id: rootId },
    )
    return [parent, ...replies].map((m) => ({ authorId: m.authorId, body: m.body }))
  }
  const topLevel = async (conversationId: string, reader = olga.id) =>
    (await asPerson<{ messages: Array<{ id: string; authorId: string; parentId: string | null; body: string }> }>(reader, 'messages.read', { conversation_id: conversationId, limit: 10 }))
      .messages

  /** The typing board Messages shows "is typing…" from (port messages.live). */
  const typing = async () =>
    (await getPort<{ typing(): { list(): unknown[]; busy(userId: string): boolean } }>('messages.live')).typing()

  /** Runs the rhythms' due slots as the job-queue tick does in every process at once (the bundle's provideTick). */
  const tick = async () => {
    if (!rhythmsLock) throw new Error('coworkers test-fixtures: a spec that runs the tick sets up its fixture with { rhythms: true }')
    const expected = opts.processes ?? 1
    if (ticks.length !== expected) throw new Error(`coworkers test-fixtures: expected ${expected} co-workers tick(s), one per process, got ${ticks.length}`)
    await Promise.all(ticks.map((t) => t()))
  }

  /** Inserts a run straight into the queue (what an app process that heard a trigger, then died, left behind). */
  const enqueue = async (r: { coworkerUserId: string; conversationId: string; threadRootId: string; triggerMessageId: string; requestedByUserId: string; triggeredAt: Date; status?: 'queued' | 'running'; startedAt?: Date; heartbeatAt?: Date }) => {
    const id = randomUUID()
    await sql`
      insert into mod_coworkers.coworker_run (id, coworker_user_id, trigger_kind, conversation_id, thread_root_id, trigger_message_id, requested_by_user_id,
        status, triggered_at, started_at, heartbeat_at)
      values (${id}, ${r.coworkerUserId}, 'mention', ${r.conversationId}, ${r.threadRootId}, ${r.triggerMessageId}, ${r.requestedByUserId},
        ${r.status ?? 'queued'}, ${r.triggeredAt}, ${r.startedAt ?? null}, ${r.heartbeatAt ?? null})`
    return id
  }

  const tearDown = async () => {
    for (const stop of extraStops) stop()
    definitions.coworkers!.stop!()
    await Promise.all(handles.map((h) => h.turns.idle()))
    const cw = ids()
    if (cw.length) {
      await sql`delete from mod_coworkers.coworker_run_notice where run_id in (select id from mod_coworkers.coworker_run where coworker_user_id = any(${cw}))`
      for (const table of ['coworker_run', 'coworker_rhythm', 'coworker_wait', 'coworker_matter']) {
        await sql`delete from ${sql(`mod_coworkers.${table}`)} where coworker_user_id = any(${cw})`
      }
    }
    const everyone = [...people.map((p) => p.id), ...cw]
    await sql`delete from assigned_task_comments where task_id in (select id from assigned_tasks where assigner_id = any(${everyone}) or assignee_id = any(${everyone}))`
    await sql`delete from assigned_tasks where assigner_id = any(${everyone}) or assignee_id = any(${everyone})`
    if (conversations.length) await sql`delete from mod_messages.message_conversations where id = any(${conversations})`
    await sql`delete from coworker_profile where user_id = any(${everyone})`
    await sql`delete from org_position where user_id = any(${everyone})`
    await sql`delete from "user" where id = any(${everyone})`
    await sql.end()
    await Promise.all(processPools.map((p) => p.end()))
    await closePools()
    await rhythmsLock?.end()
    clearPorts()
  }

  return {
    tag,
    sql,
    kernel,
    registry: kernel.registry,
    olga,
    bea,
    carl,
    admin,
    mkt,
    gtm,
    handle,
    handles,
    calls,
    costs,
    loads: () => loads,
    set script(s: Script) {
      state.script = s
    },
    set aiSource(s: 'byok' | 'eigeninference') {
      state.aiSource = s
    },
    asPerson,
    asCoworker,
    addCoworker,
    channel,
    post,
    thread,
    topLevel,
    typing,
    tick,
    enqueue,
    runs,
    runsSince,
    mark,
    notices,
    settle,
    tearDown,
  }
}

export type TurnsFixture = Awaited<ReturnType<typeof setUpTurnsFixture>>
