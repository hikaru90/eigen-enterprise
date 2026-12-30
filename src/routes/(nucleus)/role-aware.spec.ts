import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canOpen, GUARDED_PAGES, pageCapability } from '$lib/access/capabilities'
import { clearLoadedModules } from '$lib/module-host/mount-table'
import { capabilitiesFor } from '$lib/server/auth/capabilities'
import { MEMBER_ROLES, type MemberRole } from '$lib/server/auth/roles'
import { SubstrateUnavailableError } from '$lib/server/ee/client'
import { companySections } from '$lib/shell/company-nav'
import { buildShellNav } from '$lib/shell/nav'
import { settingsSections } from '$lib/shell/settings-nav'

/**
 * Contribute `2bda4814`: a member must never be offered something that
 * answers 403. Two halves:
 *  1. every guarded page's real load refuses exactly the roles whose
 *     capability set says "no" (the set and the guards cannot drift);
 *  2. the nav and the settings tabs a role is shown hold only pages its set
 *     opens — so, by 1, none of them answers 403.
 */

const { roleMock } = vi.hoisted(() => ({ roleMock: vi.fn(async (_id: string): Promise<MemberRole | null> => 'member') }))
vi.mock('$lib/server/auth/user-role', async (importOriginal) => {
  const { isAdminRole } = await import('$lib/server/auth/roles')
  const { kernelRolesFor } = await importOriginal<typeof import('$lib/server/auth/user-role')>()
  return { isAdminRole, getUserRole: roleMock, isUserAdmin: async (id: string) => isAdminRole(await roleMock(id)), kernelRolesFor }
})
vi.mock('$lib/server/members', () => ({
  humanActor: async (id: string) => ({ id, role: await roleMock(id) }),
  memberDeps: async () => ({ companyName: 'Kindred' }),
  listMembers: async () => ({ members: [], invites: [] }),
  groupDeps: async () => ({}),
  listGroups: async () => [],
  openJoinDeps: async () => ({}),
  readOpenJoin: async () => ({ openJoin: false }),
}))
vi.mock('$lib/server/overview/sources', () => ({ companyIdentity: async () => ({ name: 'Kindred', logo: null }) }))
vi.mock('$lib/server/website/owner-run', () => ({
  ownerRun: async () => ({ repositories: [], activity: [] }),
}))
// Settings → Modules reads the kernel (kernel.module_list, kernel.module_data_list and kernel.module_subscriptions, past its guard).
vi.mock('$lib/server/boot', () => ({
  appKernel: async () => ({
    activations: { get: async () => true },
    modules: { get: () => undefined },
    registry: {
      execute: async (name: string) => {
        if (name === 'kernel.module_list') return []
        if (name === 'kernel.module_data_list') return { modules: [] }
        if (name === 'kernel.module_release_status') return { modules: [] }
        if (name === 'modules.list') return { modules: [], sharing: null }
        if (name === 'kernel.module_subscriptions') return { modules: [] }
        if (name === 'settings.oauth_apps_get') return { origin: 'http://x', providers: [] }
        throw new Error(`the guarded loads checked here only list modules, their subscriptions and sign-in apps, not ${name}`)
      },
    },
  }),
}))

// Company brain › Overview reads its counts and maps through the registry as the signed-in admin.
vi.mock('$lib/server/org/person-run', () => ({
  personRun: async (_user: unknown, name: string) => {
    if (name === 'brain.overview') return { rows: [] }
    if (name === 'brain.dedupe_status') return { counts: { waiting: 0 } }
    return { nodes: [], links: [], points: [] }
  },
}))

// Settings → Domains reads the mail domains and (on a managed box) the control plane, past its guard.
vi.mock('$lib/server/domains/env', () => ({ domainsFromEnv: () => null }))
vi.mock('../../lib/core-modules/email/platform/service', () => ({
  emailPlatform: () => ({ listDomains: async () => [], owlery: { mode: async () => null } }),
}))
import { bindCorePageActions, bindCorePageHost, officialSdkHosting, officialSdkRegistrar } from '$lib/module-host/official-sdk'
import { readModulesNext } from '../../../scripts/modules-lock-file.mjs'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { domainsBundleTools } from '$lib/server/domains/domains-bundle-fixture'
import { load as brainOverview } from './m/memory/overview/+page.server'
import { _backupsDeps, load as backups } from './settings/backups/+page.server'
import { _encryptionDeps, load as encryption } from './settings/encryption/+page.server'
import { _browserSettingsDeps, load as browserSettings } from './settings/browser/+page.server'
import { _cloudReportDeps, load as cloudReport } from './settings/cloud-report/+page.server'
import { load as company } from './settings/company/+page.server'
import { _driveStorageDeps, load as driveStorage } from './settings/drive-storage/+page.server'
import { _exportDeps, load as exportPage } from './settings/export/+page.server'
import { _privacyDeps, load as members } from './settings/members/+page.server'
import { load as modules } from './settings/modules/+page.server'
import { bindTestReaderLocale } from '../../../contracts/sdk/official/test-kernel'
import { bindPageActions, pageActions } from '../../../contracts/sdk/official/pages'
import { _securityDeps, load as security } from './settings/security/+page.server'
import { load as signInApps } from './settings/sign-in-apps/+page.server'
import { _updatesDeps, load as updates } from './settings/updates/+page.server'

// Privacy mode is off here (its own specs are in $lib/server/privacy): the guards are what this file is about.
_privacyDeps.read = async () => ({ on: false, shownUserIds: [] })

// Official module pages (Settings › Domains, Drive → GitHub) reach the core through the SDK page host and page actions.
bindCorePageHost({ registry: { execute: async () => undefined } as never })
// Module server text is written in the reader's language (coreApi 1.12.0); the core binds it with the page host.
bindTestReaderLocale('en')
bindCorePageActions()

type Load = (event: never) => Promise<unknown>

/** What a module page reads past its guard in this spec: the read itself is not what is checked here. */
class PastTheGuard extends Error {}
const pastTheGuard = () => {
  throw new PastTheGuard('a module page read past its guard')
}

/** A page's load from a locked module's verified bundle (modules.lock.json), as its mount serves it. */
async function bundlePage(id: string, pattern: string): Promise<Load> {
  const definition = (await loadOfficialDefinition(id)) as unknown as { routes: Array<{ pattern: string; page?: { load?: Load } }> }
  const load = definition.routes.find((r) => r.pattern === pattern)?.page?.load
  if (!load) throw new Error(`${id}'s bundle has no page load at ${pattern}`)
  return load
}

// Domains (hikaru90/ee-mod-domains): its context services are the core's own (ctx.hosting,
// ctx.registrar); Email's mail domains (port email.mail-domains) are empty here.
await domainsBundleTools({ hosting: officialSdkHosting(), registrar: officialSdkRegistrar(), mail: async () => [], mode: async () => null })
const domains = await bundlePage('domains', '/settings/domains')
// GitHub repos (hikaru90/ee-mod-repos): switched on; its service (Drive's port, its tables) is past its guard.
await (await loadOfficialDefinition('repos')).tools({
  moduleId: 'repos',
  activations: { get: async () => true },
  ports: { get: pastTheGuard },
  data: { db: pastTheGuard },
})
const driveGithub = await bundlePage('repos', '/drive/github')
// Website, Brand and Business ledger (hikaru90/ee-mod-<id>): their tables are past their guards.
for (const id of ['website', 'brand', 'business-ledger']) {
  await (await loadOfficialDefinition(id)).tools({
    moduleId: id,
    activations: { get: async () => true },
    ports: { get: pastTheGuard },
    data: { db: pastTheGuard },
  })
}
const website = await bundlePage('website', '/m/website')
const brandExtract = await bundlePage('brand', '/brand/extract')
const brandEditor = await bundlePage('brand', '/brand/editor/[setId]')
// The invoices page reads through the tools as the person: that is past its guard.
bindPageActions({ ...pageActions(), runAsPerson: async () => pastTheGuard() })
const invoices = await bundlePage('business-ledger', '/m/business-ledger/invoices')

/** The real load of every guarded page (GUARDED_PAGES), at a path below its prefix. */
const LOADS: Record<string, { path: string; load: Load }> = {
  '/settings/browser': { path: '/settings/browser', load: browserSettings as Load },
  '/settings/cloud-report': { path: '/settings/cloud-report', load: cloudReport as Load },
  '/settings/company': { path: '/settings/company', load: company as Load },
  '/settings/domains': { path: '/settings/domains', load: domains as Load },
  '/settings/members': { path: '/settings/members', load: members as Load },
  '/settings/backups': { path: '/settings/backups', load: backups as Load },
  '/settings/encryption': { path: '/settings/encryption', load: encryption as Load },
  '/settings/drive-storage': { path: '/settings/drive-storage', load: driveStorage as Load },
  '/settings/export': { path: '/settings/export', load: exportPage as Load },
  '/settings/modules': { path: '/settings/modules', load: modules as Load },
  '/settings/security': { path: '/settings/security', load: security as Load },
  '/settings/sign-in-apps': { path: '/settings/sign-in-apps', load: signInApps as Load },
  '/settings/updates': { path: '/settings/updates', load: updates as Load },
  '/m/business-ledger/invoices': { path: '/m/business-ledger/invoices', load: invoices as Load },
  '/m/website': { path: '/m/website', load: website as Load },
  '/brand/extract': { path: '/brand/extract', load: brandExtract as Load },
  // A malformed set id is the editor's own 404 — past the guard.
  '/brand/editor': { path: '/brand/editor/not-a-set', load: brandEditor as Load },
  '/drive/github': { path: '/drive/github', load: driveGithub as Load },
  '/m/memory/overview': { path: '/m/memory/overview', load: brainOverview as Load },
}

/** The guarded pages this checkout can run: a module not released yet (modules.next.json) has no bundle to load. */
const CHECKED_PAGES = GUARDED_PAGES.filter((p) => !Object.keys(readModulesNext()).some((id) => p.prefix.startsWith(`/m/${id}`)))

/** What a load does to this person: opens (a page or its own 404) or refuses (403 / sends away). */
async function outcome(load: Load, path: string): Promise<'opens' | 'refuses'> {
  const event = {
    locals: { user: { id: 'u1', email: 'u1@k.test' } },
    url: new URL(`http://x${path}`),
    params: { setId: 'not-a-set' },
    fetch: async () => new Response(JSON.stringify({ mode: 'ask' })),
    parent: async () => ({}),
  }
  try {
    await load(event as never)
    return 'opens'
  } catch (err) {
    if (err instanceof PastTheGuard) return 'opens'
    const status = (err as { status?: number }).status
    if (status === 404) return 'opens'
    if (status === 403 || status === 303) return 'refuses'
    throw err
  }
}

const manifests = ['messages', 'calls', 'website', 'email', 'brand', 'memory', 'drive', 'recap'].map((id) => ({
  id,
  name: id,
}))
const activations = new Map(manifests.map((m) => [m.id, true]))

describe('role-aware UI: the capability set and the route guards agree', () => {
  beforeEach(() => {
    // No boot here: an empty, ready module table (Settings → Company places a traces embed).
    clearLoadedModules()
    _encryptionDeps.client = () =>
      ({
        volume: async () => {
          throw new SubstrateUnavailableError('not on a box in this spec')
        },
      }) as never
    _backupsDeps.client = () =>
      ({
        backups: async () => {
          throw new SubstrateUnavailableError('not on a box in this spec')
        },
      }) as never
    _driveStorageDeps.admin = () => ({ get: async () => ({ backend: 'local', s3: null, copy: { state: 'idle' } }) }) as never
    _exportDeps.port = async () => ({ list: async () => [] }) as never
    _browserSettingsDeps.run = (async () => ({ browsers: [] })) as never
    _cloudReportDeps.run = (async () => ({})) as never
    _securityDeps.run = (async () => ({})) as never
    _privacyDeps.read = async () => ({ on: false, shownUserIds: [] })
    _updatesDeps.client = () =>
      ({
        upgrade: async () => {
          throw new SubstrateUnavailableError('not on a box in this spec')
        },
      }) as never
  })

  it('every guarded page has its real load checked here', () => {
    expect(Object.keys(LOADS).sort()).toEqual(CHECKED_PAGES.map((p) => p.prefix).sort())
  })

  for (const role of MEMBER_ROLES) {
    for (const page of CHECKED_PAGES) {
      it(`${page.prefix}: a ${role} is refused exactly when the set says no`, async () => {
        roleMock.mockResolvedValue(role)
        const { path, load } = LOADS[page.prefix]
        const expected = capabilitiesFor(role)[page.capability] ? 'opens' : 'refuses'
        expect(await outcome(load, path)).toBe(expected)
      })
    }
  }
})

describe('role-aware UI: a member is never offered a page that refuses them', () => {
  const member = capabilitiesFor('member')

  it('the nav has no guarded page they lack, and keeps modules it does not know (Messages; Recap is off the sidebar, wish b62eee0d)', () => {
    const items = buildShellNav(manifests, activations, member).items
    for (const item of items) expect(canOpen(member, item.href)).toBe(true)
    expect(items.map((i) => i.id)).not.toContain('website')
    expect(items.map((i) => i.id)).toContain('messages')
    expect(items.map((i) => i.id)).not.toContain('recap')
  })

  it('the settings tabs hold only sections they can open', () => {
    const tabs = settingsSections(member)
    expect(tabs.map((t) => t.id)).toEqual(['account', 'llm', 'ai-usage', 'passkeys', 'secrets', 'skills', 'api-keys'])
    expect(companySections(member).map((t) => t.id)).toEqual(['org', 'coworkers', 'brain'])
    for (const tab of [...tabs, ...companySections(member)]) expect(pageCapability(tab.href) === null || member[pageCapability(tab.href)!]).toBe(true)
  })

  it('what the owner sees and a member does not is exactly what refuses the member', async () => {
    const owner = capabilitiesFor('owner')
    const ownerHrefs = [...buildShellNav(manifests, activations, owner).items, ...settingsSections(owner), ...companySections(owner)].map((i) => i.href)
    const memberHrefs = new Set(
      [...buildShellNav(manifests, activations, member).items, ...settingsSections(member), ...companySections(member)].map((i) => i.href as string),
    )
    const hidden = [...new Set(ownerHrefs.filter((h) => !memberHrefs.has(h)))]
    expect(hidden.sort()).toEqual([
      '/m/website',
      '/settings/backups',
      '/settings/browser',
      '/settings/cloud-report',
      '/settings/company',
      '/settings/domains',
      '/settings/drive-storage',
      '/settings/encryption',
      '/settings/export',
      '/settings/members',
      '/settings/modules',
      '/settings/security',
      '/settings/sign-in-apps',
      '/settings/updates',
    ])
    roleMock.mockResolvedValue('member')
    for (const href of hidden) {
      const { path, load } = LOADS[href]
      expect(await outcome(load, path)).toBe('refuses')
    }
  })
})
