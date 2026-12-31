import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { InMemoryApprovalStore } from '$lib/kernel/approvals'
import type { EngineContext } from '$lib/kernel/engine'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import { toolInputJsonSchema } from '$lib/kernel/openapi'
import { InMemoryJourneyStore } from '$lib/kernel/playbook'
import type { PersonRef, PrincipalStore } from '$lib/kernel/principals'
import { officialModuleIdsForRepo, registerOfficialModulesFromSource } from '$lib/module-host/source'
import { buildKernel } from '../../../modules/index'
import { lockedBundleDir, readModulesLock } from '../../../scripts/modules-lock-file.mjs'
import { ORCHESTRATOR_AGENT_ID, ORCHESTRATOR_DIRECT_TOOLS } from '../core-modules/orchestrator/brain'
import { bootApp, PRODUCTION_BRAIN_TURN_CONTEXT } from './boot'

/**
 * A co-worker's pinned core (COWORKER_DIRECT_TOOLS in ee-mod-coworkers server/direct-tools.ts), read
 * from the locked coworkers bundle (modules.lock.json) that the loader runs: the array literal as the
 * bundle declares it, parsed as JSON. Not found = the bundle changed shape: fail loud.
 */
function coworkerDirectTools(): string[] {
  const entry = readModulesLock().find((e: { id: string }) => e.id === 'coworkers')
  if (!entry) throw new Error('modules.lock.json pins no coworkers module')
  const bundle = readFileSync(join(lockedBundleDir(entry), 'server.mjs'), 'utf8')
  const m = /COWORKER_DIRECT_TOOLS = (\[[^\]]*\]);/.exec(bundle)
  if (!m) throw new Error('the locked coworkers bundle declares no COWORKER_DIRECT_TOOLS array')
  return JSON.parse(m[1]!) as string[]
}

/**
 * The official modules (Contacts, plan/phase-module-releases.md step 3), registered from source as
 * the loader registers their bundles at boot. bootApp is memoized per process: once per kernel.
 */
async function loadOfficialModules(
  kernel: Awaited<ReturnType<typeof bootApp>>['kernel'],
): Promise<void> {
  if (officialModuleIdsForRepo().every((id) => kernel.modules.get(id))) return
  await registerOfficialModulesFromSource(kernel)
}

/**
 * The REAL production composition (boot.ts → buildKernel → bootstrapOrchestrator
 * → gateway stage) — no stage is mocked. Only the kernel's storage is
 * in-memory (buildKernel's own injection seam), so no DB is needed. Pins the
 * production incident "unknown tool: kernel.module_activate": the web
 * server's kernel never registered the admin tools (only the CLI did).
 */
describe('bootApp — the brain turn context (plan/phase-brain-wiki.md W4)', () => {
  it('production turns carry no wiki block: the brain reads the wiki on demand (assistant cost ÷10, 2026-12-10)', () => {
    expect(PRODUCTION_BRAIN_TURN_CONTEXT).toBe('none')
  })
})

describe('bootApp — production wiring', () => {
  it('the web kernel carries the admin tools and the orchestrator reaches them through ee', async () => {
    const activations = new InMemoryActivationStore()
    const boot = await bootApp({
      env: {},
      buildKernel: () =>
        buildKernel({
          activations,
          eventSink: new InMemoryEventSink(),
          approvalStore: new InMemoryApprovalStore(),
          principals: {} as PrincipalStore,
          vcsCommitter: null,
        }),
      journeys: new InMemoryJourneyStore(),
      officialModules: { start: false },
    })
    await loadOfficialModules(boot.kernel)

    expect(boot.kernel.registry.get('kernel.module_activate')).toBeDefined()
    expect(boot.kernel.registry.get('kernel.module_list')).toBeDefined()

    // The brain acting for an admin (CB3: the person's rights) reaches the admin tools — offered
    // nothing but ee directly (progressive disclosure, owner 2026-12-14), the admin tools run through it.
    const adminPerson = { id: 'admin-1', roles: ['admin', 'member'] }
    const offered = (await boot.orchestrator.runtime.listAgentTools(ORCHESTRATOR_AGENT_ID, adminPerson)).map(
      (tool) => tool.name,
    )
    expect(offered).toEqual(['ee'])
    const reach = await boot.orchestrator.runtime.listAgentReach(ORCHESTRATOR_AGENT_ID, adminPerson)
    expect(reach).toContain('kernel.module_activate')
    expect(reach).toContain('kernel.module_list')
    // Website (hosting + GitHub) and Email (Owlery) are on from the first boot
    // (not only once a settings page opens).
    for (const id of ['website', 'email']) expect(await activations.get(id)).toBe(true)
  })

  /**
   * CB3, the announced change (plan/progress.md): through the brain a member
   * reaches exactly the member tools — their own Memory and tasks, Drive,
   * calendar, contacts, messages, calls, Contribute, the groups and whoami.
   * Every other tool the old admin agent identity reached is now the admins'
   * only (MEMBER_LOSES_VIA_BRAIN pins the list). Admins keep everything.
   */
  it('a member reaches only member tools through the brain; the admin reach they had is gone', async () => {
    const activations = new InMemoryActivationStore()
    const boot = await bootApp({
      env: {},
      buildKernel: () =>
        buildKernel({
          activations,
          eventSink: new InMemoryEventSink(),
          approvalStore: new InMemoryApprovalStore(),
          principals: {} as PrincipalStore,
          vcsCommitter: null,
        }),
      journeys: new InMemoryJourneyStore(),
      officialModules: { start: false },
    })
    await loadOfficialModules(boot.kernel)
    // bootApp is memoized per process: switch on every module of THE boot's kernel.
    for (const t of boot.kernel.registry.list()) await boot.kernel.activations.set(t.module, true)
    // The brain's reach: every tool it may run for the person, offered directly or only through ee.
    const surface = async (roles: string[]) =>
      (await boot.orchestrator.runtime.listAgentReach(ORCHESTRATOR_AGENT_ID, { id: 'p', roles })).sort()
    const member = await surface(['member'])
    const admin = await surface(['admin', 'member'])
    // What the old orchestrator identity (roles admin + agent) was offered, for everyone.
    const before = (
      await Promise.all(
        boot.kernel.registry
          .list()
          .filter((t) => t.permission.roles.some((r) => r === 'admin' || r === 'agent'))
          .map(async (t) => ((await boot.kernel.modules.isToolActive(t.name)) ? t.name : null)),
      )
    )
      .filter((n): n is string => n !== null)
      .sort()

    expect(member).toEqual([...MEMBER_KEEPS_VIA_BRAIN].sort())
    // …through the pinned core and the ee tool, which every person's brain is offered.
    for (const roles of [['member'], ['admin', 'member']]) {
      expect(
        (await boot.orchestrator.runtime.listAgentTools(ORCHESTRATOR_AGENT_ID, { id: 'p', roles })).map((t) => t.name),
      ).toContain('ee')
    }
    expect(before.filter((n) => !member.includes(n))).toEqual([...MEMBER_LOSES_VIA_BRAIN].sort())
    // Admins lose nothing.
    expect(before.filter((n) => !admin.includes(n))).toEqual([])
    // Offered is not allowed: an owner/admin tool still refuses a member when it runs.
    await expect(
      boot.kernel.registry.execute(
        'repos.set_copy_mode',
        { repoId: 1, mode: 'docs' },
        { principal: { id: 'member-1', kind: 'human', roles: ['member'] }, requestId: 'r' },
      ),
    ).rejects.toMatchObject({ code: 'permission_denied' })
  })
})

/**
 * plan/shared-memory-voice-agent-tools.md §3 — the brain reaches every
 * registry tool the asking person may run through the ee CLI tool: for each
 * brain role set, `ee tool list` is exactly the tools those roles may run (all
 * modules on), each has its input schema under `ee tool help`, and a member's
 * `ee tool run` of an admin tool is refused by the registry. Nobody reaches
 * the owner-only and service-only tools through the brain (CB3 decision: the
 * kernel owner role stays off the brain — those stay a person's own clicks).
 */
describe('bootApp — the brain reaches every tool of the person through ee', () => {
  it('per role: ee lists, explains and runs exactly the tools that role may run; admin-only refused for a member', async () => {
    const boot = await bootApp({
      env: {},
      buildKernel: () =>
        buildKernel({
          activations: new InMemoryActivationStore(),
          eventSink: new InMemoryEventSink(),
          approvalStore: new InMemoryApprovalStore(),
          principals: {} as PrincipalStore,
          vcsCommitter: null,
        }),
      journeys: new InMemoryJourneyStore(),
      officialModules: { start: false },
    })
    await loadOfficialModules(boot.kernel)
    for (const t of boot.kernel.registry.list()) await boot.kernel.activations.set(t.module, true)
    const runtime = boot.orchestrator.runtime
    // A scripted probe agent on the SAME runtime (the brain's surface + meta tools), no model.
    let script: (ctx: EngineContext) => Promise<unknown> = async () => undefined
    let result: unknown
    if (!runtime.getAgent('ee-probe')) {
      runtime.registerEngine('ee-probe', {
        run: async (_s, _i, ctx) => {
          result = await script(ctx)
          return 'ok'
        },
      })
      runtime.registerAgent({
        id: 'ee-probe',
        personaName: 'probe',
        description: 'boot.wiring ee probe',
        loopEngine: 'ee-probe',
        toolScope: 'all',
        directTools: ORCHESTRATOR_DIRECT_TOOLS,
        memoryScope: 'company',
        verificationPolicy: 'none',
        instructions: 'engine-default',
        actsAs: 'person',
        task: 'assistant.turn',
        enabled: true,
      })
    }
    const asPerson = async (person: PersonRef, run: (ctx: EngineContext) => Promise<unknown>) => {
      script = run
      await runtime.dispatch('ee-probe', 's', 'probe', undefined, { person })
      return result
    }

    const all = boot.kernel.registry.list()
    const mayRun = (roles: string[]) =>
      all
        .filter((t) => t.permission.roles.some((r) => roles.includes(r)))
        .map((t) => t.name)
        .sort()
    const member: PersonRef = { id: 'member-1', roles: ['member'] }
    const admin: PersonRef = { id: 'admin-1', roles: ['admin', 'member'] }

    for (const person of [member, admin]) {
      const expected = mayRun(person.roles)
      const { listed, direct, helps } = (await asPerson(person, async (ctx) => {
        const listed = (
          (await ctx.executeTool('ee', { args: ['tool', 'list'] })) as Array<{ name: string }>
        )
          .map((t) => t.name)
          .sort()
        const helps: Array<{ name: string; inputSchema: unknown }> = []
        for (const name of listed)
          helps.push((await ctx.executeTool('ee', { args: ['tool', 'help', name] })) as never)
        return { listed, direct: ctx.listTools().map((t) => t.name), helps }
      })) as {
        listed: string[]
        direct: string[]
        helps: Array<{ name: string; inputSchema: { type?: unknown } }>
      }
      expect(listed).toEqual(expected)
      // Progressive disclosure: the model is handed only the pinned core within the person's
      // reach, plus ee; every other tool in `expected` is reached through ee alone.
      expect(direct.filter((n) => n !== 'ee').sort()).toEqual(expected.filter((n) => ORCHESTRATOR_DIRECT_TOOLS.includes(n)))
      expect(direct).toContain('ee')
      expect(direct.length).toBeLessThan(expected.length / 5)
      expect(helps.map((h) => h.name)).toEqual(expected)
      for (const h of helps) expect(h.inputSchema).toMatchObject({ type: 'object' })
    }

    // Admin-only tools: refused for a member, through ee, by the registry — help and run alike.
    const adminOnly = mayRun(admin.roles).filter((n) => !mayRun(member.roles).includes(n))
    expect(adminOnly.length).toBeGreaterThan(100)
    const refusals = (await asPerson(member, async (ctx) => {
      const codes: Record<string, string[]> = {}
      for (const name of adminOnly) {
        for (const args of [
          ['tool', 'help', name],
          ['tool', 'run', name],
        ]) {
          try {
            await ctx.executeTool('ee', { args, input: args[1] === 'run' ? {} : undefined })
            ;(codes.ran ??= []).push(name)
          } catch (err) {
            const code = (err as { code?: string }).code ?? 'thrown'
            ;(codes[code] ??= []).push(name)
          }
        }
      }
      return codes
    })) as Record<string, string[]>
    expect(Object.keys(refusals)).toEqual(['permission_denied'])
    expect(refusals.permission_denied).toHaveLength(adminOnly.length * 2)

    // No brain role set reaches the owner-only and service-only tools.
    const nobody = all
      .filter((t) => !t.permission.roles.some((r) => admin.roles.includes(r)))
      .map((t) => t.name)
      .sort()
    expect(nobody).toEqual([...NO_BRAIN_REACH].sort())
    const ownerOnly = (await asPerson(admin, async (ctx) => {
      const codes: string[] = []
      for (const name of nobody) {
        try {
          await ctx.executeTool('ee', { args: ['tool', 'run', name], input: {} })
          codes.push('ran')
        } catch (err) {
          codes.push((err as { code?: string }).code ?? 'thrown')
        }
      }
      return codes
    })) as string[]
    expect(new Set(ownerOnly)).toEqual(new Set(['permission_denied']))
  })
})

/**
 * Progressive disclosure: the brain and the co-workers are handed a small pinned core directly
 * (AgentConfig.directTools), never the whole surface. The runtime does not fail a turn on an
 * unregistered pinned name (modules load and release on their own), so the shipped lists are
 * checked here against the full composition — and the bloat guard keeps the direct surface small.
 */
describe('bootApp — the pinned direct tools (progressive disclosure)', () => {
  it('every pinned name of the brain and the co-workers is a registered tool; the brain’s direct surface stays small', async () => {
    const boot = await bootApp({
      env: {},
      buildKernel: () =>
        buildKernel({
          activations: new InMemoryActivationStore(),
          eventSink: new InMemoryEventSink(),
          approvalStore: new InMemoryApprovalStore(),
          principals: {} as PrincipalStore,
          vcsCommitter: null,
        }),
      journeys: new InMemoryJourneyStore(),
      officialModules: { start: false },
    })
    await loadOfficialModules(boot.kernel)
    for (const t of boot.kernel.registry.list()) await boot.kernel.activations.set(t.module, true)

    const registered = new Set(boot.kernel.registry.list().map((t) => t.name))
    expect(ORCHESTRATOR_DIRECT_TOOLS.filter((n) => !registered.has(n))).toEqual([])
    const COWORKER_DIRECT_TOOLS = coworkerDirectTools()
    expect(COWORKER_DIRECT_TOOLS.length).toBeGreaterThan(0)
    expect(COWORKER_DIRECT_TOOLS.filter((n) => !registered.has(n))).toEqual([])

    const owner: PersonRef = { id: 'owner-1', roles: ['admin', 'member'] }
    const direct = await boot.orchestrator.runtime.listAgentTools(ORCHESTRATOR_AGENT_ID, owner)
    const reach = await boot.orchestrator.runtime.listAgentReach(ORCHESTRATOR_AGENT_ID, owner)
    // An admin is offered every pinned tool (all modules on) plus ee — and nothing else.
    expect(direct.map((t) => t.name).sort()).toEqual([...ORCHESTRATOR_DIRECT_TOOLS, 'ee'].sort())
    // Bloat guard: the model-facing tool definitions per turn.
    const directChars = JSON.stringify(direct).length
    const fullChars = JSON.stringify(
      boot.kernel.registry
        .list()
        .filter((t) => reach.includes(t.name))
        .map((t) => ({ name: t.name, summary: t.summary, inputJsonSchema: toolInputJsonSchema(t.inputSchema) })),
    ).length
    expect(direct.length).toBeLessThanOrEqual(40)
    expect(directChars).toBeLessThan(40_000)
    expect(reach.length).toBeGreaterThan(400)
    expect(directChars * 8).toBeLessThan(fullChars)
  })
})

/**
 * Registry tools no person reaches through the brain: the kernel owner role
 * stays off the brain (CB3) and service tools are webhooks' own. Not new — the
 * same before ee; pinned so a new one is a visible decision.
 */
const NO_BRAIN_REACH = [
  'agent.disable',
  'agent.enable',
  'github.auto_deploy',
  'website.app_auto_deploy',
] as const

/** What a member (no admin role) reaches through the brain — as themselves, under their own access checks. */
const MEMBER_KEEPS_VIA_BRAIN = [
  // Projects page status (projects S2) and deleting a question (wish 58fe92b1): a member's own word.
  'memory.set_project_status',
  // Arranging their own Projects board's columns (owner 2026-12-21): their view only.
  'memory.set_projects_board_order',
  'questions.delete',
  // The company wiki's reads (plan/phase-brain-wiki.md W3): every member's brain reads the one company wiki,
  // corrects it on the member's word (W5), searches it and files durable answers back (W4, company-shared citations only).
  'brain.wiki_correct',
  'brain.wiki_file_answer',
  'brain.wiki_history',
  'brain.wiki_index',
  'brain.wiki_log',
  'brain.wiki_read',
  'brain.wiki_search',
  // C7: which events a co-worker notices, and what became of them (counts only).
  'coworkers.event_subscriptions_get',
  'coworkers.get',
  'coworkers.jobs_list',
  'coworkers.list',
  // What a co-worker noticed: the person it was told to closes it ("Not useful").
  'coworkers.matter_close',
  'coworkers.matters_list',
  'coworkers.needs_you',
  'coworkers.notice_seen',
  'coworkers.procedure_get',
  'coworkers.procedure_list',
  'coworkers.rhythm_list',
  'coworkers.runs',
  'coworkers.templates',
  'coworkers.wait',
  // CB2: the decision kinds and the rows about them; their own Needs you questions and answers.
  'decisions.answer',
  'decisions.kinds',
  'decisions.log',
  'decisions.questions',
  // Wish 75a4e570: What's happening on the dashboard, read and refreshed by every member.
  'dashboard.patterns',
  'dashboard.patterns_refresh',
  // Wish 57d4249f: the dashboard as the person's inbox, and their own section choice.
  'dashboard.inbox',
  'dashboard.inbox_done',
  'dashboard.inbox_done_list',
  'dashboard.inbox_undone',
  'dashboard.sections',
  'dashboard.set_sections',
  // The line under the dashboard greeting, written from what the member may see.
  'dashboard.greeting',
  // The sidebar's numbers and marks, each read from its module as the member.
  'shell.attention',
  // Wish b932e322: quick search (the ⌘K spotlight) for every member.
  'search.quick',
  // Owner 2026-12-22: the date field's plain-language box.
  'dates.parse',
  'org.chart',
  'org.set_position',
  // W2: the company graph's reads, as the member (access keys before ranking).
  'brain.search',
  'brain.entity_list',
  'brain.entity_get',
  // CRM groundwork (plan/phase-crm.md C0): the entity a domain or address keys, and keying one.
  'brain.entity_by_identifier',
  'brain.entity_identifier_add',
  'brain.entity_identifier_remove',
  // The Overview page's two maps, as the member (only what they may read).
  'brain.graph_map',
  'brain.embedding_map',
  'assistant.conversation_get',
  'assistant.conversation_list',
  'assistant.conversation_search',
  'assistant.conversation_compact',
  'assistant.conversation_rename',
  // Wish 8ec921d9: follow-ups keep the assistant's "I'll tell you when …".
  'assistant.follow_up_cancel',
  'assistant.follow_up_list',
  'assistant.follow_up_schedule',
  // Wish 7478dbe4: artifacts (pages + decks in Drive) for every member.
  'artifacts.create',
  'artifacts.export_pdf',
  'artifacts.export_pptx',
  'artifacts.read',
  'artifacts.update',
  // Wishes 4fbf9991, 2734a371: images in the call chat; naming a group chat.
  'calendar.booking_pages',
  'calendar.bookings',
  'calendar.create_booking_page',
  'calendar.invite_to_call',
  'calendar.update_booking_page',
  'calls.chat_image',
  'calls.chat_post_image',
  'drive.diff_revisions',
  'drive.set_keep_revisions',
  'drive.summarize_revision_diff',
  'memory.list_thought_categories',
  'memory.set_thought_category',
  'messages.rename_conversation',
  'brand.design_asset_get',
  'brand.design_asset_list',
  'brand.design_get',
  'brand.design_render',
  'brand.guide_get',
  'brand.guide_picture_get',
  'brand.persona_list',
  'brand.material_export',
  'brand.material_text_suggest',
  'brand.social_caption_suggest',
  'brand.social_media_add',
  'brand.social_media_remove',
  'brand.social_media_reorder',
  'brand.social_media_replace',
  'brand.social_post_create',
  'brand.social_post_delete',
  'brand.social_post_design',
  'brand.social_post_get',
  'brand.social_post_list',
  'brand.social_post_update',
  'brand.social_post_upload',
  'calendar.accept_proposal',
  'calendar.add_call',
  'calendar.call_notes',
  'calendar.connect_start',
  'calendar.connections_list',
  'calendar.create_event',
  'calendar.delete_event',
  'calendar.disconnect',
  'calendar.dismiss_proposal',
  'calendar.event_parse',
  'calendar.free_busy',
  'calendar.list',
  'calendar.proposals',
  'calendar.remove_call',
  'calendar.respond',
  'calendar.set_default_visibility',
  'calendar.set_reminder',
  'calendar.set_show_colleagues',
  'calendar.set_week_view',
  'calendar.settings_get',
  'calendar.sync_now',
  'calendar.update_event',
  'calls.agenda_next',
  'calls.agenda_read',
  'calls.agenda_set',
  'calls.agenda_tick',
  'calls.brain_recap',
  'calls.brain_set',
  'calls.brain_share_answer',
  'calls.cancel',
  'calls.chat_post',
  'calls.chat_read',
  'calls.end',
  'calls.invite_guests',
  'calls.invite_members',
  'calls.list',
  'calls.mark_missed_seen',
  'calls.mute',
  'calls.recap_get',
  'calls.recap_todos',
  'calls.recap_todos_take',
  'calls.remove_guest',
  'calls.reschedule',
  'calls.schedule',
  'calls.settings_get',
  'calls.start',
  'calls.transcript_delete',
  'calls.transcript_read',
  'calls.transcript_summary',
  'calls.transcription_set',
  'contacts.create',
  'contacts.delete',
  'contacts.follow_ups',
  'contacts.get',
  'contacts.import',
  'contacts.list',
  'contacts.log_contact',
  'contacts.pipeline',
  'contacts.set_company_default_visibility',
  'contacts.set_my_default_visibility',
  'contacts.set_shared',
  'contacts.share_many',
  'contacts.update',
  'contribute.get',
  'contribute.list',
  'contribute.propose',
  'contribute.update',
  'contribute.vote',
  'drive.app_status',
  'drive.archive',
  'drive.create_document',
  'drive.create_folder',
  'drive.folder_suggestion_accept',
  'drive.folder_suggestion_dismiss',
  'drive.folder_suggestions_list',
  'drive.folder_suggestions_refresh',
  'drive.get_sharing',
  'drive.list',
  'drive.list_archived',
  'drive.list_revisions',
  'drive.list_trash',
  'drive.make_xlsx_copy',
  'drive.move',
  'drive.move_many',
  'drive.pdf_add_note',
  'drive.pdf_delete_pages',
  'drive.pdf_edit_annotations',
  'drive.pdf_extract_pages',
  'drive.pdf_fill_form',
  'drive.pdf_list_annotations',
  'drive.pdf_list_form_fields',
  'drive.pdf_merge',
  'drive.pdf_reorder',
  'drive.pdf_reply',
  'drive.pdf_rotate',
  'drive.pdf_set_properties',
  'drive.pdf_split',
  'drive.read',
  'drive.rename',
  'drive.restore',
  'drive.restore_many',
  'drive.restore_revision',
  'drive.save_file_bytes',
  'drive.search',
  'drive.set_sharing',
  'drive.share_many',
  'drive.shared_with_me',
  'drive.sheet_chart_create',
  'drive.sheet_chart_delete',
  'drive.sheet_chart_list',
  'drive.sheet_chart_update',
  'drive.sheet_comment_add',
  'drive.sheet_comment_delete',
  'drive.sheet_comment_edit',
  'drive.sheet_comment_list',
  'drive.sheet_comment_reply',
  'drive.sheet_comment_resolve',
  'drive.sheet_conditional_format_delete',
  'drive.sheet_conditional_format_list',
  'drive.sheet_conditional_format_set',
  'drive.sheet_copy_range',
  'drive.sheet_export_pdf',
  'drive.sheet_fill',
  'drive.sheet_filter',
  'drive.sheet_find_replace',
  'drive.sheet_format',
  'drive.sheet_freeze',
  'drive.sheet_hyperlink_remove',
  'drive.sheet_hyperlink_set',
  'drive.sheet_live_entries',
  'drive.sheet_live_join',
  'drive.sheet_live_submit',
  'drive.sheet_merge',
  'drive.sheet_names_delete',
  'drive.sheet_names_list',
  'drive.sheet_names_set',
  'drive.sheet_picture_delete',
  'drive.sheet_picture_insert',
  'drive.sheet_picture_update',
  'drive.sheet_pivot_create',
  'drive.sheet_pivot_delete',
  'drive.sheet_pivot_refresh',
  'drive.sheet_pivot_update',
  'drive.sheet_protect',
  'drive.sheet_read',
  'drive.sheet_rows_cols',
  'drive.sheet_shape_create',
  'drive.sheet_shape_delete',
  'drive.sheet_shape_update',
  'drive.sheet_sort',
  'drive.sheet_structure',
  'drive.sheet_tab',
  'drive.sheet_table_create',
  'drive.sheet_table_delete',
  'drive.sheet_table_update',
  'drive.sheet_validation_clear',
  'drive.sheet_validation_set',
  'drive.sheet_write',
  'drive.suggest_archive',
  'drive.trash',
  'drive.trash_many',
  'drive.unarchive',
  'drive.upload',
  'drive.view_image',
  'drive.write_text',
  'email.draft_create',
  'email.draft_delete',
  'email.draft_list',
  'email.draft_read',
  'email.draft_send',
  'email.draft_update',
  'email.label_create',
  'email.label_delete',
  'email.mail_delete_forever',
  'email.mail_label',
  'email.mail_list',
  'email.mail_mark_read',
  'email.mail_move',
  'email.mail_read',
  'email.mail_send',
  'email.mail_star',
  'email.mail_todo_to_task',
  'email.mail_update_many',
  'email.mailbox_list',
  'email.mailbox_set_ai',
  'email.recipient_suggest',
  'email.reply_suggestion_dismiss',
  'email.reply_suggestion_use',
  'email.signature_generate',
  'email.signature_get',
  'email.signature_set',
  'email.thread_export_pdf',
  // The interaction ledger (plan/phase-crm.md §3.1): a member's own switch and the reads every member has.
  'interactions.get_my_participation',
  'interactions.list',
  'interactions.set_my_participation',
  'interactions.summary',
  'kernel.whoami',
  // What changed in each release (the bell's "updated" item links it, owner 2026-12-17).
  'kernel.whats_new',
  // The tool search (brain cost cut 2026-12-15): which tools fit a task, within the caller's reach.
  'kernel.tool_search',
  'members.get_my_backup_email',
  'members.get_my_appearance',
  'members.set_my_appearance',
  'members.get_my_cursor_sharing',
  'members.set_my_cursor_sharing',
  // Wish 1fa4af6f: a member's own language (null follows the company's).
  'members.get_my_language',
  'members.set_my_language',
  'members.group_list',
  'members.remove_my_backup_email',
  'members.set_my_backup_email',
  'members.set_my_called',
  'members.set_my_name',
  'members.set_my_picture',
  'members.verify_my_backup_email',
  'memory.answer_check_in',
  'memory.apply_project_review',
  'memory.assign_thought_project',
  'memory.assign_thought_to_agent',
  'memory.bind_agent_project',
  'memory.capture_thought',
  'memory.clean_up_graph',
  'memory.company_projects',
  'memory.complete_task',
  'memory.create_project',
  'memory.create_task',
  'memory.create_text_file',
  'memory.delete_archived_thoughts',
  'memory.delete_entity',
  'memory.delete_task',
  'memory.delete_text_file',
  'memory.delete_thought',
  'memory.dismiss_project',
  'memory.edit_thought',
  'memory.get_entity',
  'memory.get_project_timeline',
  'memory.get_text_file',
  'memory.get_thought',
  'memory.intake',
  'memory.lightning_answer',
  'memory.lightning_next',
  'memory.link_text_file',
  'memory.list_agent_projects',
  'memory.list_archived_thoughts',
  'memory.list_connected_agents',
  'memory.list_projects',
  'memory.list_scheduled_tasks',
  'memory.list_tasks',
  'memory.list_text_files',
  'memory.list_thought_notes',
  'memory.list_thoughts',
  'memory.my_work',
  'memory.order_project_task',
  'memory.patterns',
  'memory.pause_scheduled_task',
  'memory.relink_thought',
  'memory.rename_project',
  'memory.reschedule_timeline_item',
  'memory.resume_scheduled_task',
  'memory.retrieve_thoughts',
  'memory.retry_enrichment',
  'memory.retry_scheduled_task_step',
  'memory.route_input',
  'memory.run_scheduled_task',
  'memory.search_text_files',
  'memory.set_project_deadline',
  'memory.set_project_focus',
  'memory.set_project_milestone',
  'memory.set_project_visibility',
  'memory.set_text_file_visibility',
  'memory.set_thought_status',
  'memory.set_timeline_item_status',
  'memory.snooze_timeline_item',
  'memory.stop_scheduled_task',
  'memory.sync_entity',
  'memory.team_overview',
  'memory.unbind_agent_project',
  'memory.unlink_text_file',
  'memory.update_entity',
  'memory.update_task',
  'memory.update_text_file',
  'messages.create_channel',
  'messages.delete',
  'messages.delete_conversation',
  'messages.download_all',
  'messages.edit',
  'messages.file_access',
  'messages.hide_conversation',
  'messages.list_channels',
  'messages.mark_read',
  'messages.members',
  'messages.open_dm',
  'messages.post',
  'messages.presence',
  'messages.react',
  'messages.read',
  'messages.set_do_not_disturb',
  'messages.set_share_where',
  'messages.search',
  'messages.show_conversation',
  'messages.thread',
  'messages.upload_attachments',
  // U2: the company's own modules — what they are, where they stand, their code (read).
  'modules.get',
  'modules.list',
  'modules.source',
  'notifications.devices',
  'notifications.inbox',
  'notifications.mark_read',
  'notifications.settings_get',
  'archive.list',
  'archive.get',
  'archive.history',
  'archive.file',
  'archive.law',
  'archive.put',
  'notifications.settings_set',
  'notifications.test',
  'questions.answer',
  'questions.ask',
  'questions.close',
  'questions.edit_answer',
  'questions.get',
  'questions.list',
  'questions.tags',
  'recap.run_now',
  'recap.latest',
  'recap.settings_get',
  'recap.settings_set',
  'reminders.complete',
  'reminders.create',
  'reminders.delete',
  'reminders.list',
  'reminders.pause',
  'reminders.resume',
  'reminders.snooze',
  'reminders.update',
  // CRM (ee-mod-crm 0.1.0): a member's work; schema rights (object fields) are checked inside the tools.
  'crm.attribute_archive',
  'crm.attribute_create',
  'crm.attribute_update',
  'crm.attributes_list',
  'crm.export_csv',
  'crm.import_csv',
  'crm.list_create',
  'crm.list_delete',
  'crm.list_entry_add',
  'crm.list_entry_remove',
  'crm.list_entry_update',
  'crm.list_update',
  'crm.lists_list',
  'crm.members_list',
  'crm.note_add',
  'crm.note_delete',
  'crm.note_edit',
  'crm.notes_list',
  'crm.objects_list',
  'crm.record_create',
  'crm.record_delete',
  'crm.record_get',
  'crm.record_merge',
  'crm.record_update',
  'crm.record_value_history',
  'crm.records_query',
  'crm.records_search',
  // CRM 0.2.0 (C5): every member reads the sync's state; switching sources and a pass now are checked as admin inside the tools.
  'crm.sync_run_now',
  'crm.sync_set',
  'crm.sync_status',
  'crm.view_create',
  'crm.view_delete',
  'crm.view_update',
  'crm.views_list',
  // SEO 0.6 (DataForSEO): members read the keywords, researches, ranks, AI answers and spend; the rest is admin.
  'search_console.dataforseo_prices',
  'search_console.dataforseo_spend',
  'search_console.dataforseo_status',
  'search_console.geo_questions',
  'search_console.geo_results',
  // SEO 0.8: members read each target keyword's progress, as they read its rank.
  'search_console.keyword_progress',
  'search_console.keyword_rankings',
  'search_console.keyword_researches',
  'search_console.keywords',
  'search_console.changes',
  // SEO 0.3 (site inventory): members read the site and its subpage suggestions, as they read the numbers.
  'search_console.crawl_site',
  'search_console.page_report',
  'search_console.site_page',
  'search_console.site_pages',
  'search_console.status',
  'search_console.suggest_subpages',
  'search_console.sync_now',
  'search_console.top_pages',
  'search_console.top_queries',
  'settings.my_ai_usage',
  'settings.my_ai_calls',
  // Kept passwords and keys they may use: references only; showing, adding, sharing and deleting refuse an agent.
  'settings.secrets_list',
  'settings.secrets_people',
  'settings.secret_add',
  'settings.secret_reveal',
  'settings.secret_update',
  'settings.secret_share',
  'settings.secret_delete',
  'skills.list',
  'skills.open',
  'skills.versions',
  'skills.create',
  'skills.import',
  'skills.update',
  'skills.restore',
  'skills.set_enabled',
  'skills.share',
  'skills.delete',
  // Support (plan/phase-support.md): the desk is a member's work; settings writes stay admin-only.
  'support.ai_readiness',
  'support.close',
  'support.conversation_get',
  'support.conversations_list',
  'support.duty_get',
  'support.duty_override',
  'support.file_answer',
  'support.gaps_list',
  'support.hand_back',
  'support.knowledge_sources_get',
  'support.reply',
  'support.reply_by_email',
  'support.rules_get',
  'support.sites_list',
  'support.style_get',
  'support.take_over',
  'support.who_is_on_duty',
  'tasks.applaud',
  'tasks.assign',
  'tasks.assignees',
  'tasks.closures',
  'tasks.comment',
  'tasks.complete',
  'tasks.list',
  'tasks.mark_seen',
  'tasks.set_project',
  'tasks.unapplaud',
  // A co-worker's browser: offered with the member role; who may use or oversee one is checked when it runs.
  'browser.choose',
  'browser.click',
  'browser.close',
  'browser.commit',
  'browser.download',
  'browser.hand_back',
  'browser.open',
  'browser.read',
  'browser.request_sign_in',
  'browser.sign_out',
  'browser.signed_in_sites',
  'browser.take_control',
  'browser.type',
  'browser.upload',
  'web.fetch',
  'web.search',
] as const

/**
 * CB3 announced change: the tools a non-admin member reached through the brain
 * (the old admin agent identity) and no longer does — the admins' tools. Not
 * in this composition, lost the same way: chat-gateway.status (owner/admin, when
 * that module is on). The recap's tools are a member's own since wish b91e73fa (their own daily recap).
 */
const MEMBER_LOSES_VIA_BRAIN = [
  // The interaction ledger's backfill is an admin's (Settings → Account shows it to owner and admins).
  'interactions.backfill',
  'interactions.backfill_status',
  // The Business ledger's invoices: the owner and admins only; every tool looks up the person too.
  'invoices.cancel',
  'invoices.discard',
  'invoices.draft_create',
  'invoices.draft_update',
  'invoices.export',
  'invoices.file',
  'invoices.finalize',
  'invoices.get',
  'invoices.law',
  'invoices.list',
  'invoices.payment_add',
  'invoices.payment_reverse',
  'invoices.receive',
  'invoices.record',
  'invoices.record_update',
  'invoices.set_filed',
  'invoices.settings_get',
  'invoices.settings_set',
  'invoices.suggest',
  'calendar.set_work_days',
  // Wish 94e80c70: noise suppression for every call is the admins' switch.
  'calls.settings_set',
  'coworkers.avatar_upload',
  'coworkers.create',
  'coworkers.disable',
  'coworkers.enable',
  // C7: an admin switches a co-worker's event kinds on and off, and labels its decisions.
  'coworkers.event_subscriptions_set',
  'decisions.label',
  'coworkers.job_stop',
  'coworkers.procedure_restore',
  'coworkers.procedure_set_enabled',
  'coworkers.procedure_update',
  'coworkers.remove',
  'coworkers.rhythm_create',
  'coworkers.rhythm_delete',
  'coworkers.rhythm_run_now',
  'coworkers.rhythm_update',
  'coworkers.update',
  'agent.list',
  'brain.intake_backfill',
  'brain.intake_status',
  'brain.intake_failures',
  'brain.intake_retry',
  'brain.graph_rebuild',
  // The Overview page's counts across audiences (owner, 2026-12-04).
  'brain.overview',
  'brain.entity_merge',
  'brain.entity_alias_remove',
  // Round 6 X8: the background dedupe's status, suggestions and answers are the admin's.
  'brain.dedupe_status',
  'brain.dedupe_suggestions',
  'brain.dedupe_decide',
  'brain.wiki_rebuild',
  'brain.wiki_revert',
  'brain.wiki_schema_get',
  'brain.wiki_schema_set',
  'brand.corpus_get',
  'brand.corpus_list',
  'brand.corpus_similar',
  'brand.criterion_add',
  'brand.design_asset_add',
  'brand.design_asset_remove',
  'brand.design_draft',
  'brand.design_save',
  'brand.example_add',
  'brand.extract_accept',
  'brand.extract_guide_start',
  'brand.extract_judge',
  'brand.extract_propose',
  'brand.extract_read',
  'brand.extract_session_get',
  'brand.extract_start',
  'brand.glossary_add',
  'brand.guide_decide',
  'brand.guide_picture_add',
  'brand.guide_reset',
  'brand.guide_review',
  'brand.guide_save',
  'brand.guide_suggest',
  'brand.lexicon_add',
  'brand.persona_create',
  'brand.persona_delete',
  'brand.persona_draft',
  'brand.persona_update',
  'brand.selection_matches',
  'brand.set_activate',
  'brand.set_create',
  'brand.set_get',
  'brand.set_list',
  'brand.set_update',
  'brand.style_adapt',
  'brand.style_use',
  'brand.token_add',
  'brand.visual_set_activate',
  'brand.visual_set_create',
  'brand.visual_set_get',
  'brand.visual_set_list',
  'brand.visual_set_update',
  // Traces (ee-mod-traces 2.0, hubs-to-cloud P5): the company's own trace view, owner/admin reads.
  'traces.list',
  'traces.get',
  'traces.stats',
  // traces 1.x tools ee-mod-traces 2.0 keeps through the deprecation window (owner/admin, as before).
  'traces.notice_get',
  'traces.notice_seen',
  'traces.sent_get',
  'traces.sent_list',
  'traces.settings_get',
  'traces.settings_set',
  'traces.withdraw',
  'demo.guest_access_get',
  'demo.guest_access_set',
  'demo.seed_company',
  'demo.status',
  'domains.list',
  'domains.recheck',
  'domains.remove',
  'domains.retry_certificate',
  'domains.set_https_only',
  'domains.set_target',
  'domains.use_hosted_address',
  'drive.app_run',
  'drive.app_stop',
  // Where Drive keeps its files (disk or S3): owner and admins; saving and the copy are a person's own act.
  'drive.storage_get',
  'drive.storage_migrate_start',
  'drive.storage_migrate_status',
  'drive.storage_set_s3',
  'drive.storage_test',
  'email.campaign_create',
  'email.campaign_delete',
  'email.campaign_get',
  'email.campaign_list',
  'email.campaign_pause',
  'email.campaign_recipients',
  'email.campaign_resume',
  'email.campaign_schedule',
  'email.campaign_update',
  'email.contact_add',
  'email.contact_lists',
  'email.contact_remove',
  'email.domain_add',
  'email.domain_delete',
  'email.domain_list',
  'email.domain_recheck',
  'email.domain_set_receiving',
  'email.domain_set_tracking',
  'email.flow_create',
  'email.flow_delete',
  'email.flow_list',
  'email.flow_set_status',
  'email.flow_update',
  'email.layout_create',
  'email.layout_delete',
  'email.layout_update',
  'email.list_contacts',
  'email.list_create',
  'email.list_delete',
  'email.list_import',
  'email.list_update',
  'email.log_cancel',
  'email.log_get',
  'email.log_list',
  'email.mailbox_admin',
  'email.mailbox_alias_add',
  'email.mailbox_alias_remove',
  'email.mailbox_assign',
  'email.mailbox_create_mine',
  'email.mailbox_create_shared',
  'email.mailbox_set_owner',
  'email.domain_set_catch_all',
  'email.mailbox_delete',
  'email.mailbox_set_address',
  'email.mailbox_set_disabled',
  'email.reputation_check',
  'email.reputation_get',
  'email.reputation_resume',
  'email.send_mail',
  'email.send_template',
  'email.sender_add',
  'email.sender_list',
  'email.sender_remove',
  'email.sender_set_default',
  'email.setup_events',
  'email.setup_receiving',
  'email.suppression_add',
  'email.suppression_list',
  'email.suppression_remove',
  'email.template_create',
  'email.template_delete',
  'email.template_get',
  'email.template_list',
  'email.template_preview',
  'email.template_sections',
  'email.template_send_test',
  'email.template_update',
  'email.analytics_reputation',
  'email.analytics_senders',
  'email.analytics_time_series',
  'email.asset_delete',
  'email.asset_list',
  'email.asset_update',
  'email.asset_upload',
  'email.contact_get',
  'email.contact_resend_confirmation',
  'email.contact_search',
  'email.contact_update',
  'email.contacts_bulk_add',
  'email.contacts_bulk_remove',
  'email.design_accept',
  'email.design_get',
  'email.design_infer',
  'email.design_proposal_dismiss',
  'email.design_update',
  'email.flow_get',
  'email.list_confirmation_template_create',
  'email.list_duplicate',
  'email.list_get',
  'email.list_set_confirmation',
  'email.log_reschedule',
  'email.queue_pause',
  'email.queue_resume',
  'email.queue_retry_failed',
  'email.queue_status',
  'email.section_ai_edit',
  'email.section_delete',
  'email.section_list',
  'email.section_reapply',
  'email.section_save',
  'email.suppression_add_many',
  'email.suppression_check',
  'email.suppression_stats',
  'email.template_ai_compose',
  'email.template_ai_copy',
  'email.template_ai_edit',
  'email.template_ai_subjects',
  'email.template_send_check',
  'email.template_export',
  'email.template_render',
  'email.template_set_meta',
  'email.webhook_call_get',
  'email.webhook_calls',
  'email.webhook_create',
  'email.webhook_delete',
  'email.webhook_events',
  'email.webhook_get',
  'email.webhook_list',
  'email.webhook_retry',
  'email.webhook_rotate_secret',
  'email.webhook_secret_reveal',
  'email.webhook_set_status',
  'email.webhook_test',
  'email.webhook_update',
  'github.app_create',
  'github.app_deploy',
  'github.repos_list',
  'github.status',
  'kernel.approvals_decide',
  'kernel.approvals_list',
  'kernel.backup_run',
  'kernel.export_company',
  'kernel.export_delete',
  'kernel.export_list',
  'kernel.export_status',
  'kernel.import_company_assign',
  'kernel.import_company_run',
  'kernel.import_company_start',
  'kernel.import_company_status',
  'kernel.module_activate',
  'kernel.module_data_delete',
  'kernel.module_data_list',
  'kernel.module_deactivate',
  'kernel.module_list',
  'kernel.module_release_available',
  'kernel.module_release_install',
  'kernel.module_release_rollback',
  'kernel.module_release_status',
  'kernel.module_subscriptions',
  'kernel.release_install',
  'kernel.release_rollback',
  'kernel.release_status',
  'kernel.cloud_report',
  'kernel.encryption_status',
  'members.group_create',
  'members.group_delete',
  'members.group_update',
  'members.get_company_language',
  'members.get_open_join',
  'members.invite',
  'members.list',
  'members.remove',
  'members.set_company_language',
  'members.set_open_join',
  'members.set_role',
  // U2: building, running and removing the company's own modules is the admins' (and the agent's for them).
  'modules.accept_sharing',
  'modules.commit',
  'modules.delete_file',
  'modules.deploy',
  'modules.import',
  'modules.logs',
  'modules.network',
  'modules.publish',
  'modules.remove',
  'modules.scaffold',
  'modules.secret_set',
  'modules.status',
  // The module store (plan/phase-module-store.md): read by admins and the agent, changed by an admin's own yes.
  'modules.store_add',
  'modules.store_get',
  'modules.store_install',
  'modules.store_list',
  'modules.store_withdraw',
  'modules.test',
  'modules.write_file',
  'owlery.status',
  'repo.merge',
  'repo.read_file',
  'repo.run',
  'repo.worktree_create',
  'repo.write_file',
  'repos.available',
  'repos.list',
  'repos.set_copy_mode',
  'repos.set_repo',
  'repos.sync_now',
  'roadmap.add_item',
  'roadmap.list_items',
  'roadmap.update_item',
  // SEO 0.6 (DataForSEO): connecting, settings, paid research and deciding targets are an admin's.
  'search_console.dataforseo_connect',
  'search_console.dataforseo_disconnect',
  'search_console.dataforseo_run_now',
  'search_console.dataforseo_settings_set',
  'search_console.dataforseo_use_managed',
  'search_console.geo_questions_set',
  'search_console.keyword_research',
  'search_console.keywords_add',
  'search_console.keywords_decide',
  'search_console.add_property',
  'search_console.bing_connect',
  'search_console.bing_disconnect',
  'search_console.bing_sites',
  'search_console.connect',
  'search_console.disconnect',
  'search_console.keyword_plan',
  'search_console.plan_apply',
  'search_console.plan_get',
  'search_console.plan_list',
  'search_console.plan_start',
  'search_console.plan_undo',
  'search_console.site_source',
  'search_console.sites',
  'ledger.status',
  'ledger.verify',
  'ledger.witness_now',
  'archive.counts',
  'archive.holds',
  'archive.settings',
  'archive.amend',
  'archive.void',
  'archive.link',
  'archive.add_rendition',
  'archive.hold',
  'archive.release',
  'archive.set_settings',
  'archive.verify',
  'security.accept',
  'security.check_now',
  'security.status',
  'security.undo_accept',
  'settings.get',
  'settings.ai_models',
  'settings.ai_credit_get',
  'settings.ai_monthly_limit_get',
  'settings.ai_monthly_limit_set',
  'settings.ai_reply_budget_get',
  'settings.ai_reply_budget_set',
  'settings.ai_usage_overview',
  'settings.ai_calls',
  'settings.logo_recrop',
  'settings.logo_remove',
  'settings.logo_set',
  'settings.member_ai_cap_get',
  'settings.member_ai_cap_set',
  'settings.oauth_app_clear',
  'settings.oauth_app_set',
  'settings.oauth_apps_get',
  'settings.plan_get',
  'settings.plan_upgrade',
  'settings.privacy_mode_get',
  'settings.privacy_mode_set',
  'settings.update',
  'substrate.app_remove',
  'substrate.backup_status',
  'substrate.domain_add',
  'substrate.domain_remove',
  'substrate.health',
  'substrate.secret_set',
  'substrate.status',
  // Support's settings (duty, rules, sites, look, knowledge): admins only.
  'support.booking_pages',
  'support.drive_folders',
  'support.duty_set',
  'support.knowledge_sources_set',
  'support.reply_senders',
  'support.rules_set',
  'support.site_create',
  // Deprecated since 0.6.6 (contracts/deprecations.ts): no site has a secret; admin tools that always refuse.
  'support.site_secret_reveal',
  'support.site_secret_rotate',
  'support.site_update',
  'support.style_set',
  'website.activity',
  'website.app_deploy',
  'website.app_deploy_status',
  'website.app_diagnose',
  'website.app_domain_remove',
  'website.app_domain_set',
  'website.app_env_delete',
  'website.app_env_reveal',
  'website.app_env_set',
  'website.app_get',
  'website.app_list',
  'website.app_logs',
  'website.app_mail_disable',
  'website.app_mail_enable',
  'website.app_remove',
  'website.app_source_commit',
  'website.app_source_find',
  'website.app_source_read',
  'website.app_source_write_check',
  'website.app_suggest_contract',
  'website.app_usage',
  'website.create_page',
  'website.delete_page',
  'website.found_company',
  'website.get_page',
  'website.github_available_repos',
  'website.github_connect_repo',
  'website.github_deploy_key_check',
  'website.github_deploy_key_create',
  'website.github_deploy_key_delete',
  'website.github_disconnect_repo',
  'website.github_inspect_repo',
  'website.github_list_repos',
  'website.list_pages',
  'website.publish_page',
  'website.site_info',
  'website.skip_founding',
  'website.update_page',
] as const
