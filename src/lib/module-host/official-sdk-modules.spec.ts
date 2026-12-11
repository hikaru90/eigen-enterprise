import { describe, expect, it } from 'vitest'
import { manifestSchema } from '$lib/kernel/manifest-schema'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import { demoManifest, DEMO_TOOL_NAMES } from '../../../modules/demo/manifest'
import { createDemoTools } from '../../../modules/demo/tools'
import { searchConsoleManifest } from '../../../modules/search-console/manifest'
import { createSearchConsoleTools } from '../../../modules/search-console/tools'
import { SEARCH_CONSOLE_TOOL_NAMES } from '../../../modules/search-console/types'

/**
 * Official modules on the SDK (modules/sdk-boundary.spec.ts) test themselves against the SDK test
 * kernel only; that their manifests pass the kernel's schema and their tools pass the kernel's
 * registration is the core's to check, here. Building the tools reads no deps (they are asked at call time).
 */
const unused = async (): Promise<never> => {
  throw new Error('this spec calls no tool')
}

describe('official modules on the SDK register into the kernel', () => {
  it('search-console: the manifest is valid and owns the search_console namespace; every tool passes registration', () => {
    expect(manifestSchema.safeParse(searchConsoleManifest).success).toBe(true)
    const modules = new ModuleRegistry(new InMemoryActivationStore())
    modules.register(searchConsoleManifest)
    expect(modules.ownerOfNamespace('search_console')?.id).toBe('search-console')
    const registry = new KernelRegistry()
    for (const t of createSearchConsoleTools(unused)) registry.register(t)
    expect(registry.list().map((t) => t.name)).toEqual([...SEARCH_CONSOLE_TOOL_NAMES])
  })

  it('demo: the manifest is valid; every tool passes registration', () => {
    expect(manifestSchema.safeParse(demoManifest).success).toBe(true)
    const modules = new ModuleRegistry(new InMemoryActivationStore())
    modules.register(demoManifest)
    const registry = new KernelRegistry()
    for (const t of createDemoTools({ registry: () => ({ execute: unused }), ports: unused })) registry.register(t)
    expect(registry.list().map((t) => t.name)).toEqual([...DEMO_TOOL_NAMES])
  })
})
