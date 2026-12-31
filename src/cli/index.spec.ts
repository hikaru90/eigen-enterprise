import type { WiredKernel } from '../../modules/index'
import type { CliDeps } from './index'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { StaticApprovalPolicy, InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import type { Principal, PrincipalStore } from '$lib/kernel/principals'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolDescriptor } from '$lib/kernel/types'
import { officialModuleIdsForRepo } from '$lib/module-host/source'
import { runCli } from './index'

/**
 * Entry-pipeline tests against fully in-memory kernels. No process
 * execution: runCli returns rendered output + exit codes directly.
 */

const PRINCIPALS: Principal[] = [
  { id: 'principal-1', kind: 'human', roles: ['admin', 'owner'] },
  { id: 'principal-2', kind: 'human', roles: ['admin'] },
]

async function makeWiredFake(options: { approvalTools?: string[] } = {}): Promise<WiredKernel> {
  const activations = new InMemoryActivationStore()
  const modules = new ModuleRegistry(activations)
  modules.register({
    id: 'memory',
    name: 'Memory',
    version: '0.1.0',
    tools: ['memory.echo'],
    permissions: { roles: ['admin', 'agent'] },
  })
  modules.register({
    id: 'email',
    name: 'Email',
    version: '0.1.0',
    tools: ['email.send_mail'],
    permissions: { roles: ['admin', 'agent'] },
  })
  modules.register({
    id: 'fixture',
    name: 'Fixture',
    version: '0.1.0',
    tools: ['fixture.owner_only'],
    permissions: { roles: ['owner'] },
  })
  await activations.set('email', true)
  await activations.set('fixture', true)
  const approvalStore = new InMemoryApprovalStore()
  const registry = new KernelRegistry({
    activationStore: activations,
    approvalPolicy: new StaticApprovalPolicy(new Set(options.approvalTools ?? [])),
    approvalStore,
  })
  const echo: ToolDescriptor = {
    name: 'memory.echo',
    module: 'memory',
    summary: 'echoes its input',
    inputSchema: z.object({ value: z.string() }),
    permission: { roles: ['admin'] },
    auditClass: 'read',
    handler: async (_ctx, input) => ({ echoed: input }),
  }
  const sendMail: ToolDescriptor = {
    name: 'email.send_mail',
    module: 'email',
    summary: 'sends mail',
    inputSchema: z.object({ to: z.string() }),
    permission: { roles: ['admin'] },
    auditClass: 'mutate',
    activity: () => 'Did a test action',
    handler: async () => ({ sent: true }),
  }
  const ownerOnly: ToolDescriptor = {
    name: 'fixture.owner_only',
    module: 'fixture',
    summary: 'owner-gated fixture for permission_denied mapping',
    inputSchema: z.object({}),
    permission: { roles: ['owner'] },
    auditClass: 'read',
    handler: async () => ({ ok: true }),
  }
  registry.register(echo)
  registry.register(sendMail)
  registry.register(ownerOnly)
  const principals: PrincipalStore = {
    getById: async (id) => PRINCIPALS.find((p) => p.id === id) ?? null,
    getByApiKey: async () => null,
  }
  return {
    registry,
    modules,
    activations,
    principals,
    approvals: approvalStore,
    eventSink: new InMemoryEventSink(),
  }
}

function depsWith(
  kernel: WiredKernel,
  tracked: WiredKernel[] = [],
  env: Record<string, string | undefined> = {},
): CliDeps {
  return {
    buildKernel: () => {
      tracked.push(kernel)
      return kernel
    },
    env,
  }
}

describe('runCli: argument failures happen before any kernel wiring', () => {
  it('prints usage and exits 1 on empty argv without building a kernel', async () => {
    const tracked: WiredKernel[] = []
    const result = await runCli([], depsWith(await makeWiredFake(), tracked))
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/usage/i)
    expect(tracked).toHaveLength(0)
  })

  it('rejects unknown command groups without building a kernel', async () => {
    const tracked: WiredKernel[] = []
    const result = await runCli(['wat'], depsWith(await makeWiredFake(), tracked))
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/unknown command group: wat/)
    expect(tracked).toHaveLength(0)
  })
})

describe('runCli: principal resolution', () => {
  it('fails loud naming both options when flag and env are absent', async () => {
    const result = await runCli(['status'], depsWith(await makeWiredFake()))
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/--principal <id>/)
    expect(result.stderr).toMatch(/EE_CLI_PRINCIPAL_ID/)
  })

  it('resolves from the env when no flag is given', async () => {
    const kernel = await makeWiredFake()
    const result = await runCli(['status'], {
      buildKernel: () => kernel,
      env: { EE_CLI_PRINCIPAL_ID: 'principal-1' },
    })
    expect(result.exitCode).toBe(0)
  })

  it('the flag wins over the env', async () => {
    const kernel = await makeWiredFake()
    // principal-2 lacks the owner role: if the env (principal-1) were used,
    // the owner-gated fixture tool would succeed; with the flag (principal-2)
    // it must be denied.
    const result = await runCli(
      ['tool', 'run', 'fixture.owner_only', '--input', '{}', '--principal', 'principal-2'],
      {
        buildKernel: () => kernel,
        env: { EE_CLI_PRINCIPAL_ID: 'principal-1' },
      },
    )
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/permission_denied/)
  })

  it('fails loud on unknown principal ids', async () => {
    const result = await runCli(['status', '--principal', 'ghost'], depsWith(await makeWiredFake()))
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/unknown principal: ghost/)
  })
})

describe('runCli: happy paths through the full registry pipeline', () => {
  const listed = (id: string, name: string, tools: string[], active: boolean) => ({
    id,
    name,
    version: '0.1.0',
    tools,
    active,
    requires: [],
    requiredBy: [],
  })

  it('registers the kernel admin tools and returns composed status as JSON', async () => {
    const kernel = await makeWiredFake()
    const result = await runCli(
      ['status', '--json'],
      depsWith(kernel, [], { EE_CLI_PRINCIPAL_ID: 'principal-1' }),
    )

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    const data = JSON.parse(result.stdout)
    // The official modules (Contacts …) are registered from source: ee reaches their tools too.
    const contacts = data.modules.find((m: { id: string }) => m.id === 'contacts')
    expect(contacts).toMatchObject({ name: 'Contacts', active: true })
    expect(contacts.tools).toEqual(
      expect.arrayContaining(['contacts.list', 'contacts.create', 'contacts.log_contact']),
    )
    expect(kernel.registry.isDynamicallyGated('contacts.create')).toBe(true)
    // Demo: reachable, never self-seeded (off), its seed and guest access gated.
    const demo = data.modules.find((m: { id: string }) => m.id === 'demo')
    expect(demo).toMatchObject({ name: 'Demo company', internal: true, active: false })
    expect(demo.tools).toEqual(
      expect.arrayContaining(['demo.seed_company', 'demo.status', 'demo.guest_access_set']),
    )
    expect(kernel.registry.isDynamicallyGated('demo.seed_company')).toBe(true)
    expect(kernel.registry.isDynamicallyGated('demo.guest_access_set')).toBe(true)
    // Recap (wish b91e73fa): needs no other module, self-seeded on (its manifest's `system`), its tools reachable from the CLI.
    const recap = data.modules.find((m: { id: string }) => m.id === 'recap')
    expect(recap).toMatchObject({ name: 'Recap', active: true, requires: [] })
    expect(recap.tools).toEqual(['recap.settings_get', 'recap.settings_set', 'recap.run_now', 'recap.latest'])
    // Calendar: reachable, self-seeded on (its manifest's `system`), its writes gated except saving one's own event (owner, 2026-12-11).
    const calendar = data.modules.find((m: { id: string }) => m.id === 'calendar')
    expect(calendar).toMatchObject({ name: 'Calendar', active: true })
    expect(calendar.tools).toEqual(
      expect.arrayContaining(['calendar.list', 'calendar.create_event', 'calendar.accept_proposal']),
    )
    expect(kernel.registry.isDynamicallyGated('calendar.accept_proposal')).toBe(true)
    expect(kernel.registry.isDynamicallyGated('calendar.create_event')).toBe(false)
    // Traces too (ee-mod-traces 2.0): its local trace view's reads reachable (internal: no module card); nothing is sent anywhere.
    const traces = data.modules.find((m: { id: string }) => m.id === 'traces')
    expect(traces).toMatchObject({ internal: true })
    expect(traces.tools).toEqual(expect.arrayContaining(['traces.list', 'traces.get', 'traces.stats']))
    // The 1.x sharing tools stay registered through their deprecation window (contracts/deprecations.ts, since 0.6.4); retry_failed is gone.
    expect(traces.tools).toEqual(expect.arrayContaining(['traces.sent_list', 'traces.settings_set', 'traces.notice_seen', 'traces.withdraw']))
    expect(traces.tools).not.toContain('traces.retry_failed')
    // Make a wish too: registered from source, its tools reachable, its writes gated (internal: no module card).
    const contribute = data.modules.find((m: { id: string }) => m.id === 'contribute')
    expect(contribute).toMatchObject({ name: 'Make a wish', internal: true })
    expect(contribute.tools).toEqual(expect.arrayContaining(['contribute.list', 'contribute.propose', 'contribute.vote']))
    expect(kernel.registry.isDynamicallyGated('contribute.propose')).toBe(true)
    // Domains too: registered from source, internal, its five tools reachable.
    const domains = data.modules.find((m: { id: string }) => m.id === 'domains')
    expect(domains).toMatchObject({ name: 'Domains', internal: true })
    expect(domains.tools).toEqual(
      expect.arrayContaining(['domains.list', 'domains.set_target', 'domains.remove', 'domains.recheck', 'domains.retry_certificate']),
    )
    // Brand: reachable, self-seeded on (its manifest's `system`), its go-lives and Social delete gated.
    const brand = data.modules.find((m: { id: string }) => m.id === 'brand')
    expect(brand).toMatchObject({ name: 'Brand', active: true })
    expect(brand.tools).toEqual(
      expect.arrayContaining(['brand.set_list', 'brand.visual_set_activate', 'brand.style_adapt', 'brand.style_use']),
    )
    expect(kernel.registry.isDynamicallyGated('brand.visual_set_activate')).toBe(true)
    expect(kernel.registry.isDynamicallyGated('brand.set_activate')).toBe(true)
    expect(kernel.registry.isDynamicallyGated('brand.social_post_delete')).toBe(true)
    // Messages: reachable, self-seeded on (its manifest's `system`), as before the move.
    const messages = data.modules.find((m: { id: string }) => m.id === 'messages')
    expect(messages).toMatchObject({ name: 'Messages', active: true })
    expect(messages.tools).toEqual(expect.arrayContaining(['messages.post', 'messages.read', 'messages.presence']))
    // Website: reachable, self-seeded on (its manifest's `system`), publish / connect / deploy gated.
    const website = data.modules.find((m: { id: string }) => m.id === 'website')
    expect(website).toMatchObject({ name: 'Website', active: true })
    expect(website.tools).toEqual(
      expect.arrayContaining(['website.create_page', 'website.app_deploy', 'substrate.status', 'github.status']),
    )
    expect(kernel.registry.isDynamicallyGated('website.publish_page')).toBe(true)
    expect(kernel.registry.isDynamicallyGated('website.app_deploy')).toBe(true)
    const official = officialModuleIdsForRepo()
    expect(data.modules.filter((m: { id: string }) => !official.includes(m.id))).toEqual([
      { ...listed('memory', 'Memory', ['memory.echo'], false), core: false },
      { ...listed('email', 'Email', ['email.send_mail'], true), core: false },
      { ...listed('fixture', 'Fixture', ['fixture.owner_only'], true), core: false },
      {
        id: 'kernel',
        name: 'Kernel',
        internal: true,
        version: '0.2.0',
        description:
          'Module activation, approval decisions, who the agent runs as (whoami), the company settings (read; changes always wait for a person), privacy mode (owner and admins; each switch waits for a person), the daily AI cap per member and a person’s own AI usage today, a person’s own notification devices and settings, a person’s own kept passwords and keys (as references, never a value), the skills the AI works by (a person’s own and the company’s), what changed in each release (What’s new), what eigenEnterprise Cloud sees of the company (the last report this server sent; owner and admins), the company logo, a backup now and installing a release (each waits for the owner), the company export (owner only) and importing one into a fresh install (admins; each step waits for a person), the stored tables of removed modules (list, delete; admins), and the decision plane: decision kinds with their agreement, the decision log, and a person’s open decision questions and answers.',
        tools: [
          'kernel.module_list',
          'kernel.module_activate',
          'kernel.module_deactivate',
          'kernel.approvals_list',
          'kernel.approvals_decide',
          'kernel.whoami',
          'settings.get',
          'settings.ai_models',
          'settings.update',
          'notifications.devices',
          'notifications.test',
          'notifications.settings_get',
          'notifications.settings_set',
          'notifications.inbox',
          'notifications.mark_read',
          'kernel.whats_new',
          'kernel.cloud_report',
          'settings.logo_set',
          'settings.logo_recrop',
          'settings.logo_remove',
          'kernel.backup_run',
          'kernel.release_install',
          'kernel.release_status',
          'kernel.encryption_status',
          'kernel.release_rollback',
          'kernel.module_release_status',
          'kernel.module_release_install',
          'kernel.module_release_rollback',
          'kernel.module_release_available',
          'kernel.module_subscriptions',
          'settings.member_ai_cap_get',
          'settings.member_ai_cap_set',
          'settings.my_ai_usage',
          'settings.my_ai_calls',
          'settings.privacy_mode_get',
          'settings.privacy_mode_set',
          'settings.ai_monthly_limit_get',
          'settings.ai_monthly_limit_set',
          'settings.ai_reply_budget_get',
          'settings.ai_reply_budget_set',
          'settings.oauth_apps_get',
          'settings.oauth_app_set',
          'settings.oauth_app_clear',
          'settings.ai_credit_get',
          'settings.ai_usage_overview',
          'settings.ai_calls',
          'settings.plan_get',
          'settings.plan_upgrade',
          'kernel.export_company',
          'kernel.export_status',
          'kernel.export_list',
          'kernel.export_delete',
          'kernel.import_company_start',
          'kernel.import_company_assign',
          'kernel.import_company_run',
          'kernel.import_company_status',
          'kernel.module_data_list',
          'kernel.module_data_delete',
          'decisions.kinds',
          'decisions.log',
          'decisions.questions',
          'decisions.answer',
          'decisions.label',
          'dashboard.patterns',
          'dashboard.patterns_refresh',
          'search.quick',
          'dates.parse',
          'dashboard.inbox',
          'dashboard.sections',
          'dashboard.set_sections',
          'dashboard.inbox_done',
          'dashboard.inbox_undone',
          'dashboard.inbox_done_list',
          'dashboard.greeting',
          'shell.attention',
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
          'security.status',
          'security.check_now',
          'security.accept',
          'security.undo_accept',
          'ledger.status',
          'ledger.verify',
          'ledger.witness_now',
          'archive.list',
          'archive.get',
          'archive.history',
          'archive.file',
          'archive.counts',
          'archive.holds',
          'archive.settings',
          'archive.law',
          'archive.verify',
          'archive.put',
          'archive.amend',
          'archive.void',
          'archive.link',
          'archive.add_rendition',
          'archive.hold',
          'archive.release',
          'archive.set_settings',
          'kernel.tool_search',
        ],
        active: true,
        core: true,
        requires: [],
        requiredBy: [],
      },
    ])
    expect(data.pendingApprovals).toEqual([])
    expect(kernel.registry.get('kernel.module_list')).toBeDefined()
    expect(kernel.registry.get('kernel.approvals_decide')).toBeDefined()
    expect(await kernel.activations.get('kernel')).toBe(true)
  })

  it('activates a module through kernel.module_activate and shows it in status', async () => {
    const kernel = await makeWiredFake()
    const env = { EE_CLI_PRINCIPAL_ID: 'principal-1' }
    const deps: CliDeps = { buildKernel: () => kernel, env }

    const activated = await runCli(['module', 'activate', 'memory'], deps)
    expect(activated.exitCode).toBe(0)

    const status = await runCli(['status', '--json'], deps)
    const data = JSON.parse(status.stdout)
    expect(data.modules[0].active).toBe(true)
  })

  it('renders human-readable module lines without --json', async () => {
    const kernel = await makeWiredFake()
    const result = await runCli(['module', 'list', '--principal', 'principal-1'], depsWith(kernel))
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(/memory/)
    expect(result.stdout).toMatch(/INACTIVE/)
  })
})

describe('runCli: error and approval exit-code mapping', () => {
  it('maps approval_required to exit 3 with the pending approval id, and lists it', async () => {
    const kernel = await makeWiredFake({ approvalTools: ['email.send_mail'] })
    const env = { EE_CLI_PRINCIPAL_ID: 'principal-1' }
    const deps: CliDeps = { buildKernel: () => kernel, env }

    const blocked = await runCli(
      ['tool', 'run', 'email.send_mail', '--input', '{"to":"a@example.com"}'],
      deps,
    )
    expect(blocked.exitCode).toBe(3)
    const error = JSON.parse(blocked.stderr)
    expect(error.code).toBe('approval_required')
    expect(typeof error.approvalId).toBe('string')

    const listed = await runCli(['approvals', 'list', '--status', 'pending', '--json'], deps)
    expect(listed.exitCode).toBe(0)
    expect(JSON.parse(listed.stdout)).toHaveLength(1)
  })

  it('decides a pending approval through the registry, then the tool runs', async () => {
    const kernel = await makeWiredFake({ approvalTools: ['email.send_mail'] })
    const env = { EE_CLI_PRINCIPAL_ID: 'principal-1' }
    const deps: CliDeps = { buildKernel: () => kernel, env }

    const blocked = await runCli(
      ['tool', 'run', 'email.send_mail', '--input', '{"to":"a@example.com"}'],
      deps,
    )
    const { approvalId } = JSON.parse(blocked.stderr)

    const decided = await runCli(['approvals', 'decide', approvalId, '--approve', '--json'], deps)
    expect(decided.exitCode).toBe(0)
    expect(JSON.parse(decided.stdout).status).toBe('approved')

    const run = await runCli(
      ['tool', 'run', 'email.send_mail', '--input', '{"to":"a@example.com"}'],
      deps,
    )
    expect(run.exitCode).toBe(0)
    expect(JSON.parse(run.stdout)).toEqual({ sent: true })
  })

  it('maps module_inactive to exit 1 with its code', async () => {
    const kernel = await makeWiredFake()
    const result = await runCli(
      ['tool', 'run', 'memory.echo', '--input', '{"value":"x"}', '--principal', 'principal-1'],
      depsWith(kernel),
    )
    expect(result.exitCode).toBe(1)
    expect(JSON.parse(result.stderr).code).toBe('module_inactive')
  })

  it('maps permission_denied to exit 1 with its code', async () => {
    const kernel = await makeWiredFake()
    const result = await runCli(
      [
        'tool',
        'run',
        'fixture.owner_only',
        '--input',
        '{}',
        '--principal',
        'principal-2',
        '--json',
      ],
      depsWith(kernel),
    )
    expect(result.exitCode).toBe(1)
    expect(JSON.parse(result.stderr).code).toBe('permission_denied')
  })
})
