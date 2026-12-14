import { describe, expect, it } from 'vitest'
import { manifestSchema } from '$lib/kernel/manifest-schema'
import { InMemoryActivationStore, ModuleRegistry, type ModuleManifest } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolDescriptor } from '$lib/kernel/types'
import { loadOfficialDefinition } from './source'

/**
 * Official modules on the SDK test themselves against the SDK test kernel only (in their own repos:
 * search-console and demo are pinned in modules.lock.json); that their manifests pass the kernel's
 * schema and their tools pass the kernel's registration is the core's to check, here, on the verified
 * bundles the release ships. Building the tools reads no deps (they are asked at call time).
 */
const unused = new Proxy(
  {},
  {
    get: (_t, key) => {
      if (key === 'then') return undefined
      throw new Error(`this spec calls no service (ctx.${String(key)})`)
    },
  },
)
/** The context the bundles bind at tools(ctx): services they only declare against or read later. */
const ctx = (moduleId: string) => ({ moduleId, oauth: { client: () => unused }, secrets: unused, decisions: unused, registry: unused, ports: unused, data: unused })

async function registered(id: string) {
  const definition = await loadOfficialDefinition(id)
  const manifest = definition.manifest as ModuleManifest
  expect(manifestSchema.safeParse(manifest).success).toBe(true)
  const modules = new ModuleRegistry(new InMemoryActivationStore())
  modules.register(manifest)
  const registry = new KernelRegistry()
  for (const t of (await definition.tools(ctx(id))) as ToolDescriptor[]) registry.register(t)
  return { manifest, modules, names: registry.list().map((t) => t.name) }
}

describe('official modules on the SDK register into the kernel', () => {
  it('search-console: the manifest is valid and owns the search_console namespace; every tool passes registration', async () => {
    const { manifest, modules, names } = await registered('search-console')
    expect(modules.ownerOfNamespace('search_console')?.id).toBe('search-console')
    expect(names).toEqual([...(manifest.tools ?? [])])
    expect(names).toContain('search_console.status')
  })

  it('demo: the manifest is valid; every tool passes registration', async () => {
    const { manifest, names } = await registered('demo')
    expect(names).toEqual([...(manifest.tools ?? [])])
    expect(names).toEqual(expect.arrayContaining(['demo.seed_company', 'demo.status', 'demo.guest_access_get', 'demo.guest_access_set']))
  })
})
