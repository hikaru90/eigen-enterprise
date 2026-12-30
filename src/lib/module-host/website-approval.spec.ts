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
 * Website left for its own repo (hikaru90/ee-mod-website, modules.lock.json): the tools are its
 * verified bundle's descriptors (permission, schema, approval gate as it declares them). Nothing here
 * reaches the website's own handlers: the kernel refuses first, and the click test's delete handler
 * is a recording stand-in, since what is checked is the core's click path, not the website's store.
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
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolContext } from '$lib/kernel/types'
import type { ToolDescriptor } from '$lib/kernel/types'
import { loadOfficialDefinition } from './source'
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

/** The website bundle's tools and the gate it declares (manifest.approvalGated). */
async function websiteBundle(): Promise<{ tools: ToolDescriptor[]; gated: string[] }> {
  const d = await loadOfficialDefinition('website')
  const manifest = d.manifest as { approvalGated?: string[] }
  return { tools: (await d.tools({})) as ToolDescriptor[], gated: manifest.approvalGated ?? [] }
}

/** Every handler call that got past the kernel (none may, in the refusal tests). */
function reached(tools: ToolDescriptor[]): { tools: ToolDescriptor[]; calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    tools: tools.map((t) => ({
      ...t,
      handler: async () => {
        calls.push(t.name)
        throw new Error(`${t.name}: the kernel let this call through`)
      },
    })),
  }
}

describe("D11 through the core's registry: agent deploys go through approval, never around it", () => {
  it("under 'ask' the agent's deploy waits for the owner; nothing reaches ee", async () => {
    const bundle = await websiteBundle()
    expect(bundle.gated).toContain('website.app_deploy')
    const { tools, calls } = reached(bundle.tools)
    const registry = new KernelRegistry({
      approvalPolicy: new ModeAwareApprovalPolicy(new Set(bundle.gated), new InMemoryApprovalModeStore('ask')),
      approvalStore: new InMemoryApprovalStore(),
    })
    for (const t of tools) registry.register(t)
    const err = await registry
      .execute('website.app_deploy', { repo: 'kindred/shop', branch: 'main', name: 'shop', kind: 'web', contract: form }, agent)
      .catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err.code).toBe('approval_required')
    expect(calls).toEqual([])
  })

  it('website.app_suggest_contract is owner/admin only: the agent and members are refused before anything reaches ee', async () => {
    const { tools, calls } = reached((await websiteBundle()).tools)
    const registry = new KernelRegistry()
    for (const t of tools) registry.register(t)
    const input = { name: 'shop', repo: 'kindred/shop', branch: 'main' }
    for (const ctx of [agent, member]) {
      const err = await registry.execute('website.app_suggest_contract', input, ctx).catch((e) => e)
      expect(err).toBeInstanceOf(KernelError)
      expect(err.code).toBe('permission_denied')
    }
    expect(calls).toEqual([])
  })
})

describe("a website page's click runs through the core's registry as the owner (pageActions().runAsClick)", () => {
  let pages: Set<string>
  let approvals: ListedApprovalStore
  let registry: KernelRegistry

  beforeEach(async () => {
    pages = new Set(['old'])
    approvals = new ListedApprovalStore()
    registry = new KernelRegistry({
      approvalPolicy: new ModeAwareApprovalPolicy(new Set(['website.delete_page']), new InMemoryApprovalModeStore('ask')),
      approvalStore: approvals,
    })
    const del = (await websiteBundle()).tools.find((t) => t.name === 'website.delete_page')!
    registry.register({
      ...del,
      handler: async (_ctx, input) => {
        const { slug } = input as { slug: string }
        pages.delete(slug)
        return { slug, title: 'Old offer', kind: 'page', visibility: 'public' }
      },
    })
    const activations = new InMemoryActivationStore()
    for (const t of createAdminTools({ eventSink: new InMemoryEventSink(), tool: (name) => registry.get(name), modules: new ModuleRegistry(activations), activations, approvals }))
      registry.register(t)
    appKernelMock.mockResolvedValue({ registry })
    bindCorePageActions()
  })

  it("an always-ask delete: the owner's click is recorded as their approval, then the page is deleted", async () => {
    await pageActions().runAsClick('u1', 'website.delete_page', { slug: 'old' })
    expect(pages.has('old')).toBe(false)
    const decided = await approvals.list()
    expect(decided).toHaveLength(1)
    expect(decided[0]).toMatchObject({ toolName: 'website.delete_page', status: 'approved', decidedBy: 'u1' })
  })

  it('the agent asking for the same delete waits for the owner; the page stays', async () => {
    const err = await registry.execute('website.delete_page', { slug: 'old' }, agent).catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err.code).toBe('approval_required')
    expect(pages.has('old')).toBe(true)
  })

  it('a member is refused by the permission step (the click is not a back door)', async () => {
    const err = await registry.execute('website.delete_page', { slug: 'old' }, member).catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err.code).toBe('permission_denied')
    expect(pages.has('old')).toBe(true)
  })
})
