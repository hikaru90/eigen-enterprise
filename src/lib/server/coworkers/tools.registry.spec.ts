import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { coworkerPrincipal } from '$lib/kernel/principals'
import type { ToolContext } from '$lib/kernel/types'
import { prepareAvatar } from '$lib/server/profile/avatar'
import { sharedTestDriveStore } from '$lib/server/drive-files/test-store'
import { coworkersOnPostgres, type Coworker, type CoworkersHarness, type Person } from './events-fixtures'

// Avatars are kept in the Drive storage's profile folder.
process.env.DRIVE_STORAGE_DIR ??= sharedTestDriveStore()

// The company's AI source (eigenInference or its own key), as the harness sets it.
vi.mock('$lib/server/llm/slots', async (orig) => {
  const actual = (await orig()) as typeof import('$lib/server/llm/slots')
  const sw = () => (globalThis as Record<string, { decision: unknown; source: unknown } | undefined>).__eeCoworkerEventsSpec
  return {
    ...actual,
    resolveSlot: async (...a: Parameters<typeof actual.resolveSlot>) => (a[0] === 'decision' && sw()?.decision ? sw()!.decision : actual.resolveSlot(...a)),
    companySlotSource: async (...a: Parameters<typeof actual.companySlotSource>) => sw()?.source ?? actual.companySlotSource(...a),
  }
})

/**
 * Moved from modules/coworkers/tools.spec.ts (co-workers on the SDK): the co-workers' tools through
 * the kernel's real registry and approval policy — the core's side of the contract, so it runs in
 * the core. The tools refuse through the SDK's toolError: the core's host makes it the kernel's
 * KernelError.
 *
 * Now against the signed bundle (hikaru90/ee-mod-coworkers, modules.lock.json) on the test database
 * (:5433), registered on a core kernel as the loader registers it (events-fixtures.ts): the host's
 * model pool, weekly schedules, identity store, avatar store and member roles are the real ones;
 * Messages (its bundle) decides who may see a conversation; the run log, rhythms, notices and event
 * observations are the module's tables (rows a turn writes are written there directly where a test
 * needs a past run). The co-worker turns are started (start(ctx)), so a change reloads their agents
 * and a rhythm's run runs. The shared database holds other runs' people and co-workers: lists are
 * compared on this test's own.
 */

const url = process.env.DATABASE_URL?.trim()

// Every test waits on Messages' NOTIFY and the started turns, while other spec processes share the database: a minute each.
describe.skipIf(!url)('the co-workers tools on the kernel registry (Postgres, signed bundle)', { timeout: 60_000 }, () => {
  let h: CoworkersHarness
  let olga: Person
  let ari: Person
  let mo: Person
  let ownerCtx: ToolContext
  let memberCtx: ToolContext

  beforeAll(async () => {
    h = await coworkersOnPostgres()
    await h.start()
  }, 60_000)
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await h.reset()
    await h.setMode('allow_all')
    h.switches.source = 'byok'
    olga = await h.person('olga', 'admin', 'olga')
    ari = await h.person('ari', 'admin', 'ari')
    mo = await h.person('mo', 'member', 'mo')
    ownerCtx = { principal: { id: olga.id, kind: 'human', roles: ['admin', 'member'] }, requestId: 'r-olga' }
    memberCtx = { principal: { id: mo.id, kind: 'human', roles: ['member'] }, requestId: 'r-mo' }
  })

  const exec = <T = Record<string, unknown>>(name: string, input: Record<string, unknown>, ctx: ToolContext) =>
    h.run<T>({ id: ctx.principal.id, role: ctx.principal.roles.includes('admin') ? 'admin' : 'member' }, name, input)
  /** Runs an always-ask tool: the call waits, a person (olga) approves, the same call runs. */
  const approved = async <T = Record<string, unknown>>(name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<T> => {
    const out = await h.approved<T>({ id: ctx.principal.id, role: ctx.principal.roles.includes('admin') ? 'admin' : 'member' }, name, input, olga)
    // A co-worker this test made: removed with this run's rows.
    if (name === 'coworkers.create') h.track((out as { id: string }).id)
    return out
  }
  const tool = (name: string) => h.tool(name)
  const asCoworker = (cw: { id: string }): ToolContext => ({ principal: coworkerPrincipal(cw.id, `coworker-${cw.id}`), requestId: 'r-cw' })
  const coworkerRun = <T = Record<string, unknown>>(cw: { id: string }, name: string, input: Record<string, unknown>) =>
    h.asCoworker<T>({ id: cw.id, agentId: `coworker-${cw.id}` } as Coworker, name, input)
  const modelIdOf = async (id: string) => (await h.operator`select model_id from coworker_profile where user_id = ${id}`)[0]!.model_id as string

  describe('coworkers on eigenInference (wish cd140a7a: no model to pick, none named)', () => {
    it('the deprecated modelId keeps its old shape: the stored pick, a string', async () => {
      h.switches.source = 'eigeninference'
      const cw = await approved<{ modelId: unknown }>('coworkers.create', { template_id: 'designer' }, ownerCtx)
      expect(cw.modelId).toBe('~deepseek/deepseek-flash-latest')
    })

    it('create refuses a model_id, and without one the co-worker shows no model', async () => {
      h.switches.source = 'eigeninference'
      await expect(approved('coworkers.create', { template_id: 'designer', model_id: 'qwen/qwen3.8-flash' }, ownerCtx)).rejects.toMatchObject({
        code: 'invalid_input',
        message: expect.stringContaining('eigenInference'),
      })
      const cw = await approved<{ id: string; modelLabel: string }>('coworkers.create', { template_id: 'designer' }, ownerCtx)
      expect(cw.modelLabel).toBe('eigenInference')
      const list = await exec<{ coworkers: Array<{ id: string; modelLabel: string }> }>('coworkers.list', {}, ownerCtx)
      expect(list.coworkers.filter((c) => c.id === cw.id).map((c) => c.modelLabel)).toEqual(['eigenInference'])
      expect((await exec<{ modelLabel: unknown }>('coworkers.get', { user_id: cw.id }, ownerCtx)).modelLabel).toBe('eigenInference')
      await expect(exec('coworkers.update', { user_id: cw.id, model_id: 'qwen/qwen3.8-flash' }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_input' })
    })

    it("stores the pool's chat pick (DeepSeek), which applies once the company is on its own key", async () => {
      h.switches.source = 'eigeninference'
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'designer' }, ownerCtx)
      expect(await modelIdOf(cw.id)).toBe('~deepseek/deepseek-flash-latest')
    })

    it('on the own key the pick shows and can be changed', async () => {
      const cw = await approved<{ id: string; modelId: string; modelLabel: string }>('coworkers.create', { template_id: 'designer', model_id: 'qwen/qwen3.8-flash' }, ownerCtx)
      expect(cw).toMatchObject({ modelId: 'qwen/qwen3.8-flash', modelLabel: 'qwen/qwen3.8-flash' })
      const up = await exec<{ modelId: string; modelLabel: string }>('coworkers.update', { user_id: cw.id, model_id: 'mistralai/mistral-large-4-0' }, ownerCtx)
      expect(up).toMatchObject({ modelId: 'mistralai/mistral-large-4-0', modelLabel: 'mistralai/mistral-large-4-0' })
    })
  })

  describe('coworkers module', () => {
    it('owns exactly its tools, in the coworkers and org namespaces', async () => {
      const manifest = h.definition.manifest as { toolNamespaces: string[]; tools: string[] }
      expect(manifest.toolNamespaces).toEqual(['coworkers', 'org'])
      expect((await h.toolsOf()).map((t) => t.name)).toEqual([...manifest.tools])
      for (const name of manifest.tools) expect(tool(name).module).toBe('coworkers')
    })

    it('reads are for every member; writes for admins and the agent; create and remove always ask', () => {
      const gated = (h.definition.manifest as { approvalGated: string[] }).approvalGated
      for (const name of ['coworkers.templates', 'coworkers.list', 'coworkers.get', 'coworkers.runs', 'org.chart']) {
        expect(tool(name)).toMatchObject({ auditClass: 'read', permission: { roles: ['admin', 'member', 'agent'] } })
      }
      for (const name of ['coworkers.create', 'coworkers.update', 'coworkers.enable', 'coworkers.disable', 'coworkers.remove']) {
        expect(tool(name)).toMatchObject({ auditClass: 'mutate', permission: { roles: ['admin', 'agent'] } })
      }
      expect(tool('coworkers.create')).toMatchObject({ approvalAlways: true, approvalRisk: 'internal' })
      expect(tool('coworkers.remove')).toMatchObject({ approvalAlways: true, approvalRisk: 'destructive' })
      for (const name of gated) expect(tool(name).approvalRisk).toBe('internal')
      expect(tool('org.set_position').permission.roles).toEqual(['admin', 'member', 'agent'])
    })

    it('templates lists the catalog', async () => {
      const out = await exec<{ templates: Array<{ id: string }> }>('coworkers.templates', {}, memberCtx)
      expect(out.templates.map((t) => t.id)).toEqual(['marketing-manager', 'go-to-market-manager', 'designer', 'ops-analyst', 'finance-analyst', 'customer-success-lead'])
    })

    it('create waits for a yes even in allow_all, then makes the co-worker; the activity names it', async () => {
      await expect(exec('coworkers.create', { template_id: 'marketing-manager', name: 'Mara' }, ownerCtx)).rejects.toMatchObject({ code: 'approval_required' })
      const cw = await approved<{ id: string; name: string }>('coworkers.create', { template_id: 'marketing-manager', name: 'Mara' }, ownerCtx)
      expect(cw.name).toBe('Mara')
      expect(tool('coworkers.create').activity!({ template_id: 'marketing-manager' }, cw)).toBe('Created the AI co-worker Mara')
      const list = await exec<{ coworkers: Array<{ id: string }> }>('coworkers.list', {}, ownerCtx)
      expect(list.coworkers.filter((c) => c.id === cw.id)).toHaveLength(1)
    })

    it('create refuses a model outside the chat pool, before anyone is asked', async () => {
      await expect(approved('coworkers.create', { template_id: 'designer', model_id: 'openai/gpt-made-up' }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_model' })
      await expect(exec('coworkers.create', { template_id: 'nope' }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_input' })
    })

    it('a member reads the chart but cannot create; a co-worker reads but writes nothing', async () => {
      await expect(exec('coworkers.create', { template_id: 'designer' }, memberCtx)).rejects.toMatchObject({ code: 'permission_denied' })
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'designer' }, ownerCtx)
      const chart = await coworkerRun<{ people: Array<{ id: string; kind: string }> }>(cw, 'org.chart', {})
      const ours = new Set([olga.id, ari.id, mo.id, cw.id])
      expect(chart.people.filter((p) => ours.has(p.id)).map((p) => `${p.id}:${p.kind}`)).toEqual([`${olga.id}:human`, `${ari.id}:human`, `${mo.id}:human`, `${cw.id}:coworker`])
      await expect(h.kernel.registry.execute('coworkers.disable', { user_id: cw.id }, asCoworker(cw))).rejects.toMatchObject({ code: 'permission_denied' })
      await expect(coworkerRun(cw, 'org.set_position', { user_id: cw.id, title: 'CEO' })).rejects.toMatchObject({ code: 'forbidden' })
    })

    it('org.set_position: a member edits their own seat; cycles are refused', async () => {
      await expect(exec('org.set_position', { user_id: mo.id, title: 'Engineer', accountabilities: ['Ship'] }, memberCtx)).resolves.toMatchObject({ title: 'Engineer' })
      await expect(exec('org.set_position', { user_id: mo.id, reports_to_user_id: olga.id }, memberCtx)).rejects.toMatchObject({ code: 'forbidden' })
      await exec('org.set_position', { user_id: mo.id, reports_to_user_id: ari.id }, ownerCtx)
      await expect(exec('org.set_position', { user_id: ari.id, reports_to_user_id: mo.id }, ownerCtx)).rejects.toMatchObject({ code: 'org_cycle' })
    })

    it('update, disable, enable wait on the approval mode (ask), and remove always asks', async () => {
      await h.setMode('ask')
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'ops-analyst' }, ownerCtx)
      await expect(exec('coworkers.disable', { user_id: cw.id }, ownerCtx)).rejects.toMatchObject({ code: 'approval_required' })
      const before = Date.now()
      const removed = await approved<{ removedAt: string | null; enabled: boolean }>('coworkers.remove', { user_id: cw.id }, ownerCtx)
      expect(removed).toMatchObject({ removedAt: expect.any(String), enabled: false })
      expect(Date.parse(removed.removedAt!)).toBeGreaterThanOrEqual(before - 1000)
      expect(Date.parse(removed.removedAt!)).toBeLessThanOrEqual(Date.now())
    })

    it('every co-worker change is announced in process, so the turns reload their agents (C3)', async () => {
      const settled = async () => {
        await new Promise((r) => setTimeout(r, 200))
        return h.loads()
      }
      const start = await settled()
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'designer' }, ownerCtx)
      await exec('coworkers.update', { user_id: cw.id, model_id: 'mistralai/mistral-large-4-0' }, ownerCtx)
      await exec('coworkers.disable', { user_id: cw.id }, ownerCtx)
      await exec('coworkers.enable', { user_id: cw.id }, ownerCtx)
      await approved('coworkers.remove', { user_id: cw.id }, ownerCtx)
      // A refused change announces nothing.
      await expect(exec('coworkers.update', { user_id: cw.id, name: 'Back' }, ownerCtx)).rejects.toMatchObject({ code: 'removed' })
      expect((await settled()) - start).toBe(5)
    })
  })

  /** A channel Olga, Mo and the co-worker are in (private: other spec processes hear public ones), a DM of Olga and the co-worker, and a message in each that asks for no turn. */
  async function places(cw: { id: string }) {
    const launch = await h.channel(olga, 'launch', { private: true, members: [mo.id, cw.id] })
    const dm = await h.dm(olga, [cw.id])
    const root = await h.post(olga, launch, 'The launch plan.')
    // Written by the co-worker itself, so it asks for no turn (these runs are the test's own rows).
    const dmMessage = (await coworkerRun<{ message: { id: string } }>(cw, 'messages.post', { conversation_id: dm, body: 'A quick answer.' })).message.id
    await h.settle()
    return { launch, dm, root, dmMessage }
  }
  const insertRun = async (r: {
    coworker: string
    kind: string
    conversation: string
    threadRoot: string | null
    triggerMessage: string | null
    requestedBy: string
    triggeredAt: Date
    status: string
    triggerKey?: string
    stopReason?: string
    error?: string
    costUsd?: number
    startedAt?: Date
    endedAt?: Date
  }) =>
    (
      await h.operator`
        insert into mod_coworkers.coworker_run
          (coworker_user_id, trigger_kind, conversation_id, thread_root_id, trigger_message_id, requested_by_user_id, triggered_at,
           status, trigger_key, stop_reason, error, cost_usd, started_at, ended_at)
        values (${r.coworker}, ${r.kind}, ${r.conversation}, ${r.threadRoot}, ${r.triggerMessage}, ${r.requestedBy}, ${r.triggeredAt},
          ${r.status}, ${r.triggerKey ?? null}, ${r.stopReason ?? null}, ${r.error ?? null}, ${r.costUsd ?? 0}, ${r.startedAt ?? null}, ${r.endedAt ?? null})
        returning id`
    )[0]!.id as string

  describe('coworkers.runs (C3): the run log', () => {
    it('lists a co-worker’s turns newest first with trigger, status, cost and timings; hides where a reader may not look', async () => {
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'marketing-manager', name: 'Mara' }, ownerCtx)
      const { launch, dm, root, dmMessage } = await places(cw)
      const first = await insertRun({
        coworker: cw.id,
        kind: 'mention',
        conversation: launch,
        threadRoot: root,
        triggerMessage: root,
        requestedBy: mo.id,
        triggeredAt: new Date('2026-11-23T09:01:00Z'),
        status: 'done',
        costUsd: 0.0123,
        startedAt: new Date('2026-11-23T09:01:01Z'),
        endedAt: new Date('2026-11-23T09:01:09Z'),
      })
      const second = await insertRun({
        coworker: cw.id,
        kind: 'dm',
        conversation: dm,
        threadRoot: null,
        triggerMessage: dmMessage,
        requestedBy: olga.id,
        triggeredAt: new Date('2026-11-23T09:05:00Z'),
        status: 'stopped',
        stopReason: 'daily_cap',
        error: 'reached its daily spend cap',
        endedAt: new Date('2026-11-23T09:05:01Z'),
      })

      const owner = await exec<{ runs: Array<Record<string, unknown>> }>('coworkers.runs', { user_id: cw.id }, ownerCtx)
      expect(owner.runs).toEqual([
        expect.objectContaining({
          id: second,
          triggerKind: 'dm',
          status: 'stopped',
          stopReason: 'daily_cap',
          conversationId: dm,
          threadRootId: null,
          threadUrl: `/messages?c=${dm}`,
          hidden: false,
          requestedByUserId: olga.id,
          startedAt: null,
        }),
        expect.objectContaining({
          id: first,
          triggerKind: 'mention',
          status: 'done',
          stopReason: null,
          costUsd: 0.0123,
          threadUrl: `/messages?c=${launch}&t=${root}`,
          triggerMessageId: root,
          triggeredAt: '2026-11-23T09:01:00.000Z',
          startedAt: '2026-11-23T09:01:01.000Z',
          endedAt: '2026-11-23T09:01:09.000Z',
        }),
      ])
      // The member is not in that DM: the run is listed, where it ran is not.
      const member = await exec<{ runs: Array<Record<string, unknown>> }>('coworkers.runs', { user_id: cw.id, limit: 5 }, memberCtx)
      expect(member.runs[0]).toMatchObject({ id: second, hidden: true, conversationId: null, threadRootId: null, triggerMessageId: null, threadUrl: null })
      expect(member.runs[1]).toMatchObject({ id: first, hidden: false, conversationId: launch })
      expect((await exec<{ runs: unknown[] }>('coworkers.runs', { user_id: cw.id, limit: 1 }, ownerCtx)).runs).toHaveLength(1)
    })

    it('an unknown co-worker answers not_found', async () => {
      await expect(exec('coworkers.runs', { user_id: 'nobody' }, memberCtx)).rejects.toMatchObject({ code: 'not_found' })
    })
  })

  describe('rhythms and Needs you (C6)', () => {
    /** The next Monday or Wednesday 09:00 in Berlin after `now` (independent of the module's schedule code). */
    function nextMondayOrWednesdayNineBerlin(now: Date): string {
      const part = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', ...o }).format(d)
      for (let day = 0; day <= 8; day++) {
        const noon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + day, 12))
        if (!['Mon', 'Wed'].includes(part(noon, { weekday: 'short' }))) continue
        const offsetH = Number(part(noon, { hour: 'numeric', hourCycle: 'h23' })) - 12
        const at = new Date(Date.UTC(noon.getUTCFullYear(), noon.getUTCMonth(), noon.getUTCDate(), 9 - offsetH))
        if (at > now) return at.toISOString()
      }
      throw new Error('no Monday or Wednesday within 8 days')
    }

    it('members read rhythms; admins create, change, run now and delete them; output schemas hold', async () => {
      for (const name of ['coworkers.rhythm_list', 'coworkers.needs_you']) expect(tool(name)).toMatchObject({ auditClass: 'read', permission: { roles: ['admin', 'member', 'agent'] } })
      for (const name of ['coworkers.rhythm_create', 'coworkers.rhythm_update', 'coworkers.rhythm_delete', 'coworkers.rhythm_run_now']) {
        expect(tool(name)).toMatchObject({ auditClass: 'mutate', permission: { roles: ['admin', 'agent'] } })
        expect(tool(name).outputSchema).toBeDefined()
      }
      expect(tool('coworkers.notice_seen')).toMatchObject({ auditClass: 'mutate', permission: { roles: ['admin', 'member', 'agent'] } })
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'marketing-manager', name: 'Mara' }, ownerCtx)
      const launch = await h.channel(olga, 'launch', { private: false })
      const other = randomUUID()
      const rhythm = { weekdays: ['MO', 'WE'], time: '09:00', time_zone: 'Europe/Berlin', instruction: 'Post the standup.', conversation_id: launch }

      await expect(exec('coworkers.rhythm_create', { user_id: cw.id, ...rhythm }, memberCtx)).rejects.toMatchObject({ code: 'permission_denied' })
      await expect(exec('coworkers.rhythm_create', { user_id: cw.id, ...rhythm, conversation_id: other }, ownerCtx)).rejects.toMatchObject({ code: 'not_found' })
      await expect(exec('coworkers.rhythm_create', { user_id: cw.id, ...rhythm, time: '9:00' }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_input' })
      const now = new Date()
      const created = await exec<{ id: string; nextAt: string }>('coworkers.rhythm_create', { user_id: cw.id, ...rhythm }, ownerCtx)
      expect(created).toMatchObject({ targetTitle: `#${h.channelName(launch)}`, weekdays: ['MO', 'WE'], nextAt: nextMondayOrWednesdayNineBerlin(now) })

      const listed = await exec<{ rhythms: { id: string }[]; targets: Array<{ id: string }> }>('coworkers.rhythm_list', { user_id: cw.id }, memberCtx)
      expect(listed.rhythms.map((r) => r.id)).toEqual([created.id])
      expect(listed.targets.filter((t) => t.id === launch)).toEqual([{ id: launch, title: `#${h.channelName(launch)}`, kind: 'channel' }])

      const off = await exec<{ enabled: boolean; nextAt: null }>('coworkers.rhythm_update', { rhythm_id: created.id, enabled: false }, ownerCtx)
      expect(off).toMatchObject({ enabled: false, nextAt: null })

      const ran = await exec<{ run: { id: string; triggerKind: string; status: string } }>('coworkers.rhythm_run_now', { rhythm_id: created.id }, ownerCtx)
      expect(ran.run).toMatchObject({ triggerKind: 'rhythm', status: 'queued', rhythmId: created.id })
      // Started in this process: its turn runs and posts the standup in #launch.
      await h.settle()
      expect(await h.runs([cw.id])).toEqual([expect.objectContaining({ id: ran.run.id, triggerKind: 'rhythm', status: 'done' })])
      // (The started turns also resume other runs' unfinished turns in the shared database: only this co-worker's count.)
      expect(h.calls.filter((c) => c.agentId === `coworker-${cw.id}`).map((c) => c.sessionId)).toEqual([`coworker:${cw.id}:run:${ran.run.id}`])

      await expect(exec('coworkers.rhythm_delete', { rhythm_id: created.id }, memberCtx)).rejects.toMatchObject({ code: 'permission_denied' })
      expect(await exec('coworkers.rhythm_delete', { rhythm_id: created.id }, ownerCtx)).toEqual({ id: created.id, deleted: true })
      expect((await exec<{ rhythms: unknown[] }>('coworkers.rhythm_list', { user_id: cw.id }, memberCtx)).rhythms).toEqual([])
    })

    it('needs_you lists only your own notices with where to look; notice_seen clears one, and refuses another person’s', async () => {
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'marketing-manager', name: 'Mara' }, ownerCtx)
      const { launch, root } = await places(cw)
      const at = new Date()
      const run = await insertRun({
        coworker: cw.id,
        kind: 'rhythm',
        conversation: launch,
        threadRoot: root,
        triggerMessage: null,
        requestedBy: olga.id,
        triggeredAt: at,
        status: 'done',
        triggerKey: `rhythm:r:${randomUUID()}`,
        endedAt: at,
      })
      await h.operator`insert into mod_coworkers.coworker_run_notice (run_id, user_id, created_at) values (${run}, ${olga.id}, ${at})`

      const mine = await exec<{ notices: Array<{ href: string; coworker: { name: string } }> }>('coworkers.needs_you', {}, ownerCtx)
      expect(mine.notices).toEqual([expect.objectContaining({ href: `/messages?c=${launch}&t=${root}`, coworker: { id: cw.id, name: 'Mara' } })])
      expect((await exec<{ notices: unknown[] }>('coworkers.needs_you', {}, memberCtx)).notices).toEqual([])
      await expect(exec('coworkers.notice_seen', { run_id: run }, memberCtx)).rejects.toMatchObject({ code: 'not_found' })
      expect(await exec('coworkers.notice_seen', { run_id: run }, ownerCtx)).toEqual({ runId: run, seen: true })
      expect((await exec<{ notices: unknown[] }>('coworkers.needs_you', {}, ownerCtx)).notices).toEqual([])
    })
  })

  describe('event subscriptions (C7)', () => {
    it('members read which events a co-worker notices and what became of them; only admins switch kinds on and off', async () => {
      expect(tool('coworkers.event_subscriptions_get')).toMatchObject({ auditClass: 'read', permission: { roles: ['admin', 'member', 'agent'] } })
      expect(tool('coworkers.event_subscriptions_set')).toMatchObject({ auditClass: 'mutate', permission: { roles: ['admin', 'agent'] } })
      const cw = await approved<{ id: string }>('coworkers.create', { template_id: 'marketing-manager', name: 'Mara' }, ownerCtx)

      const kinds = (...on: string[]) => ['channel_message', 'shared_mail', 'task_overdue', 'calendar', 'crm'].map((kind) => ({ kind, on: on.includes(kind) }))
      // Every source is off until an admin switches it on.
      const off = await exec('coworkers.event_subscriptions_get', { user_id: cw.id }, memberCtx)
      expect(off).toMatchObject({ userId: cw.id, kinds: kinds(), dailyRunLimit: 20, runsToday: 0 })
      // The per-co-worker hourly limit is gone (routing: one call per message).
      expect(off).not.toHaveProperty('hourlyLimit')

      await expect(exec('coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: ['channel_message'] }, memberCtx)).rejects.toMatchObject({ code: 'permission_denied' })
      await expect(exec('coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: ['mail'] }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_input' })
      const on = await exec('coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: ['channel_message'] }, ownerCtx)
      expect(on).toMatchObject({ kinds: kinds('channel_message') })
      expect((await h.operator`select event_kind from mod_coworkers.coworker_event_subscription where coworker_user_id = ${cw.id}`).map((r) => r.event_kind)).toEqual(['channel_message'])

      // What it heard is counted, skipped ones included (visible, never a silent drop): a route the router skipped, as it stores one.
      const now = new Date()
      const [route] = await h.operator`
        insert into mod_coworkers.coworker_event_route (event_kind, event_id, conversation_id, author_user_id, outcome, candidates, questions, error, created_at, updated_at)
        values ('channel_message', ${`m1_${h.tag}`}, null, 'someone', 'skipped_author_cap', 1, 0, 'the author’s daily AI budget is spent', ${now}, ${now})
        returning id`
      await h.operator`
        insert into mod_coworkers.coworker_event_observation (coworker_user_id, event_kind, event_id, conversation_id, outcome, error, route_id, created_at, updated_at)
        values (${cw.id}, 'channel_message', ${`m1_${h.tag}`}, null, 'skipped_author_cap', 'the author’s daily AI budget is spent', ${route!.id}, ${now}, ${now})`
      const counted = await exec<{ lastHour: Record<string, number>; lastDay: Record<string, number> }>('coworkers.event_subscriptions_get', { user_id: cw.id }, memberCtx)
      expect(counted.lastHour).toMatchObject({ skipped_author_cap: 1, observed: 0 })
      expect(counted.lastDay).toMatchObject({ skipped_author_cap: 1 })
      await h.operator`delete from mod_coworkers.coworker_event_route where id = ${route!.id}`

      expect(await exec('coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: [] }, ownerCtx)).toMatchObject({ kinds: kinds() })
      await expect(exec('coworkers.event_subscriptions_get', { user_id: 'nobody' }, memberCtx)).rejects.toMatchObject({ code: 'not_found' })
    })
  })

  /** A one-colour WebP picture of the given size. */
  const webp = async (width = 256, height = width): Promise<Uint8Array> =>
    new Uint8Array(await sharp({ create: { width, height, channels: 3, background: '#4060a0' } }).webp().toBuffer())
  const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')

  describe('multi-manager and avatar tool inputs (WS6)', () => {
    it('coworkers.create and coworkers.update accept reports_to_user_ids, avatar_preset, and avatar_sha256', async () => {
      // A stored avatar (its hash is what coworkers.update accepts).
      const { sha256: SHA } = await exec<{ sha256: string }>('coworkers.avatar_upload', { image_base64: b64(await webp(300)), mime: 'image/webp' }, ownerCtx)
      const cw = await approved<Record<string, unknown>>(
        'coworkers.create',
        { template_id: 'designer', name: 'Dana', reports_to_user_ids: [ari.id, mo.id], avatar_preset: 'prism' },
        ownerCtx,
      )
      expect(cw).toMatchObject({
        image: '/avatars/coworkers/prism.svg',
        reportsToUserId: ari.id,
        reportsToUserIds: [ari.id, mo.id],
        accountableHumans: [
          { id: ari.id, name: 'ari', reason: 'chain' },
          { id: mo.id, name: 'mo', reason: 'chain' },
        ],
      })

      const updated = await exec<Record<string, unknown>>('coworkers.update', { user_id: cw.id, reports_to_user_ids: [mo.id, olga.id], avatar_sha256: SHA }, ownerCtx)
      expect(updated).toMatchObject({ image: `/api/people/avatar/${SHA}`, reportsToUserId: mo.id, reportsToUserIds: [mo.id, olga.id] })

      const chart = await exec<{ people: Array<Record<string, unknown>> }>('org.chart', {}, ownerCtx)
      expect(chart.people.find((p) => p.id === cw.id)).toMatchObject({ image: `/api/people/avatar/${SHA}`, reportsToUserIds: [mo.id, olga.id] })
    })

    it('org.set_position accepts reports_to_user_ids', async () => {
      const seat = await exec<Record<string, unknown>>('org.set_position', { user_id: mo.id, reports_to_user_ids: [ari.id, olga.id] }, ownerCtx)
      expect(seat).toMatchObject({ reportsToUserId: ari.id, reportsToUserIds: [ari.id, olga.id] })
    })
  })

  describe('coworkers.avatar_upload (CLI + agent upload a custom avatar)', () => {
    it('is an admin/agent write that waits on no approval', async () => {
      await h.setMode('ask')
      expect(tool('coworkers.avatar_upload')).toMatchObject({ auditClass: 'mutate', permission: { roles: ['admin', 'agent'] } })
      expect((h.definition.manifest as { approvalGated: string[] }).approvalGated).not.toContain('coworkers.avatar_upload')
    })

    it('stores a valid square WebP and returns a hash coworkers.update accepts', async () => {
      await h.setMode('ask')
      const bytes = await webp()
      const out = await exec<{ sha256: string; image: string }>('coworkers.avatar_upload', { image_base64: b64(bytes), mime: 'image/webp' }, ownerCtx)
      // The hash names the picture as the core stores it (its own WebP encoding).
      const stored = await prepareAvatar(bytes, 'image/webp')
      if (!stored.ok) throw new Error(stored.error)
      const sha = createHash('sha256').update(stored.webp).digest('hex')
      expect(out).toEqual({ sha256: sha, image: `/api/people/avatar/${sha}` })
      const cw = await approved<Record<string, unknown>>('coworkers.create', { template_id: 'designer', name: 'Dana', avatar_sha256: out.sha256 }, ownerCtx)
      expect(cw.image).toBe(`/api/people/avatar/${sha}`)
    })

    it('refuses members, bad base64, non-WebP and non-square or too-small pictures', async () => {
      await expect(exec('coworkers.avatar_upload', { image_base64: b64(await webp()), mime: 'image/webp' }, memberCtx)).rejects.toMatchObject({ code: 'permission_denied' })
      await expect(exec('coworkers.avatar_upload', { image_base64: 'not base64!', mime: 'image/webp' }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_input' })
      await expect(exec('coworkers.avatar_upload', { image_base64: b64(new Uint8Array(80).fill(1)), mime: 'image/webp' }, ownerCtx)).rejects.toMatchObject({
        code: 'invalid_input',
        message: expect.stringContaining('not a readable image/webp'),
      })
      await expect(exec('coworkers.avatar_upload', { image_base64: b64(await webp(256, 128)), mime: 'image/webp' }, ownerCtx)).rejects.toMatchObject({
        code: 'invalid_input',
        message: expect.stringContaining('square'),
      })
      await expect(exec('coworkers.avatar_upload', { image_base64: b64(await webp(32)), mime: 'image/webp' }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_input' })
      await expect(exec('coworkers.avatar_upload', { image_base64: b64(await webp()), mime: 'image/png' }, ownerCtx)).rejects.toMatchObject({ code: 'invalid_input' })
    })
  })
})
