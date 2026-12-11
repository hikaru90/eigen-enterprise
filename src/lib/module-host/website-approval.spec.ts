import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The website's tools through the core's real registry: permission and approval (D11). Website on the
 * SDK runs its own specs against the SDK test kernel (no registry, the owner's click as approval);
 * these two moved here so the kernel's permission and approval steps stay covered for the website:
 *  - an agent's deploy under approval mode "ask" waits for the owner and nothing reaches ee (was
 *    modules/website/apps/tools.spec.ts "D11: agent deploys go through approval"), and only an admin
 *    human gets website.app_suggest_contract (the registry refuses the agent and a member);
 *  - a page's click (pageActions().runAsClick, the core's bindCorePageActions → ownerRun) runs the
 *    tool through the registry as the owner: an always-ask tool's approval is recorded as the owner's
 *    decision, then it runs.
 */

const { appKernelMock } = vi.hoisted(() => ({ appKernelMock: vi.fn() }))
vi.mock('$lib/server/boot', () => ({ appKernel: appKernelMock }))
vi.mock('../../../modules/index', () => ({ ensureSystemModulesActive: async () => undefined }))

import { pageActions } from '../../../contracts/sdk/official/pages'
import { createAdminTools } from '$lib/kernel/admin-tools'
import {
  type ApprovalRequest,
  type ApprovalStatus,
  InMemoryApprovalModeStore,
  InMemoryApprovalStore,
  ModeAwareApprovalPolicy,
} from '$lib/kernel/approvals'
import { KernelError } from '$lib/kernel/errors'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolContext } from '$lib/kernel/types'
import { InMemoryConnectedRepoStore } from '../../../modules/website/github/repos-store'
import { InMemoryServiceStore } from '../../../modules/website/apps/store'
import { FakeEe, fakeServerDeps } from '../../../modules/website/apps/testing'
import { APP_AGENT_GATED_TOOLS, createAppTools } from '../../../modules/website/apps/tools'
import { InMemoryWebsiteStore } from '../../../modules/website/store'
import { createWebsiteTools } from '../../../modules/website/tools'
import { bindCoreOfficialHost, bindCorePageActions } from './official-sdk'

// toolError in the website's code throws the kernel's KernelError, as in the live host.
bindCoreOfficialHost()

const agent: ToolContext = { principal: { id: 'agent-1', kind: 'agent', roles: ['agent'] }, requestId: 'r' }
const member: ToolContext = { principal: { id: 'm', kind: 'human', roles: ['member'] }, requestId: 'r' }

const form = { runtime: 'node' as const, nodeVersion: '22', install: 'npm install --omit=dev', start: 'node index.js', health: '/' }

/** The in-memory approval store plus the admin tools' list (kernel.approvals_list reads it). */
class ListedApprovalStore extends InMemoryApprovalStore {
  private readonly seen = new Map<string, ApprovalRequest>()
  override async create(req: ApprovalRequest) {
    const stored = await super.create(req)
    this.seen.set(stored.id, stored)
    return stored
  }
  override async decide(id: string, status: 'approved' | 'denied', decidedBy: string) {
    const decided = await super.decide(id, status, decidedBy)
    this.seen.set(id, decided)
    return decided
  }
  async list(status?: ApprovalStatus): Promise<ApprovalRequest[]> {
    return [...this.seen.values()].filter((r) => status === undefined || r.status === status)
  }
}

async function appTools() {
  const ee = new FakeEe()
  const repos = new InMemoryConnectedRepoStore()
  await repos.add({
    repoId: 42,
    fullName: 'kindred/shop',
    branch: 'main',
    htmlUrl: 'https://github.com/kindred/shop',
    cloneUrl: 'https://github.com/kindred/shop.git',
    visibility: 'public',
    authKind: 'public',
    installationId: null,
    deployKeyId: null,
    connectedBy: 'human:u1',
  })
  const tools = createAppTools({
    ee,
    repos,
    services: new InMemoryServiceStore(),
    chat: async () => ({ choices: [{ message: { content: '{}' } }] }),
    mailKeys: { mint: async () => ({ id: 'k', raw: 'r' }), revoke: async () => undefined },
    mintToken: async () => 'ghs_SECRET_TOKEN',
    now: () => new Date('2026-10-20T10:00:00Z'),
    ...fakeServerDeps(),
  })
  return { ee, tools }
}

describe("D11 through the core's registry: agent deploys go through approval, never around it", () => {
  it("under 'ask' the agent's deploy waits for the owner; nothing reaches ee", async () => {
    const { ee, tools } = await appTools()
    const registry = new KernelRegistry({
      approvalPolicy: new ModeAwareApprovalPolicy(new Set(APP_AGENT_GATED_TOOLS), new InMemoryApprovalModeStore('ask')),
      approvalStore: new InMemoryApprovalStore(),
    })
    for (const t of tools) registry.register(t)
    const err = await registry
      .execute('website.app_deploy', { repo: 'kindred/shop', branch: 'main', name: 'shop', kind: 'web', contract: form }, agent)
      .catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err.code).toBe('approval_required')
    expect(ee.calls).toEqual([])
  })

  it('website.app_suggest_contract is owner/admin only: the agent and members are refused before anything reaches ee', async () => {
    const { ee, tools } = await appTools()
    const registry = new KernelRegistry()
    for (const t of tools) registry.register(t)
    const input = { name: 'shop', repo: 'kindred/shop', branch: 'main' }
    for (const ctx of [agent, member]) {
      const err = await registry.execute('website.app_suggest_contract', input, ctx).catch((e) => e)
      expect(err).toBeInstanceOf(KernelError)
      expect(err.code).toBe('permission_denied')
    }
    expect(ee.calls).toEqual([])
  })
})

describe("a website page's click runs through the core's registry as the owner (pageActions().runAsClick)", () => {
  let store: InMemoryWebsiteStore
  let approvals: ListedApprovalStore
  let registry: KernelRegistry

  beforeEach(async () => {
    store = new InMemoryWebsiteStore()
    await store.createPage({ slug: 'old', title: 'Old offer', body: 'x', kind: 'page', visibility: 'public' })
    approvals = new ListedApprovalStore()
    registry = new KernelRegistry({
      approvalPolicy: new ModeAwareApprovalPolicy(new Set(['website.delete_page']), new InMemoryApprovalModeStore('ask')),
      approvalStore: approvals,
    })
    for (const t of createWebsiteTools({ store, classify: (async () => ({ audience: 'public_website' })) as never })) registry.register(t)
    const activations = new InMemoryActivationStore()
    for (const t of createAdminTools({ tool: (name) => registry.get(name), modules: new ModuleRegistry(activations), activations, approvals }))
      registry.register(t)
    appKernelMock.mockResolvedValue({ registry })
    bindCorePageActions()
  })

  it("an always-ask delete: the owner's click is recorded as their approval, then the page is deleted", async () => {
    await pageActions().runAsClick('u1', 'website.delete_page', { slug: 'old' })
    expect(await store.getPage('old')).toBeNull()
    const decided = await approvals.list()
    expect(decided).toHaveLength(1)
    expect(decided[0]).toMatchObject({ toolName: 'website.delete_page', status: 'approved', decidedBy: 'u1' })
  })

  it('the agent asking for the same delete waits for the owner; the page stays', async () => {
    const err = await registry.execute('website.delete_page', { slug: 'old' }, agent).catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err.code).toBe('approval_required')
    expect(await store.getPage('old')).not.toBeNull()
  })

  it('a member is refused by the permission step (the click is not a back door)', async () => {
    const err = await registry.execute('website.delete_page', { slug: 'old' }, member).catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err.code).toBe('permission_denied')
    expect(await store.getPage('old')).not.toBeNull()
  })
})
