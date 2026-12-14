import { describe, expect, it } from 'vitest'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { InMemoryApprovalModeStore, InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import { registerOfficialModulesFromSource } from '$lib/module-host/source'
import { buildKernel } from '../../../../modules/index'
import { listMcpTools } from './server'

/**
 * The SEO tools over MCP (owner, 2026-12-14: "make sure everything is exposed over the MCP"): the
 * locked search-console bundle (modules.lock.json, hikaru90/ee-mod-search-console) registers
 * search_console.keyword_plan and the site inventory's tools, and an MCP client's tools/list
 * carries them with the inputs they need and an outputSchema the MCP SDK client can compile (a
 * client validates structuredContent against it). What the tools return is the module's own spec.
 */
async function seoListing() {
  const kernel = buildKernel({
    activations: new InMemoryActivationStore(),
    eventSink: new InMemoryEventSink(),
    approvalStore: new InMemoryApprovalStore(),
    approvalMode: new InMemoryApprovalModeStore('ask'),
    vcsCommitter: null,
  })
  await registerOfficialModulesFromSource(kernel)
  await kernel.activations.set('search-console', true)
  const tools = await listMcpTools(kernel.registry, kernel.activations)
  return new Map(tools.filter((t) => t.name.startsWith('search_console.')).map((t) => [t.name, t]))
}

describe('the SEO tools over MCP (locked search-console bundle)', () => {
  it('lists keyword_plan with the keyword as its required input and a compilable outputSchema', async () => {
    const plan = (await seoListing()).get('search_console.keyword_plan')
    expect(plan?.description).toMatch(/ONE keyword/)
    expect(plan?.inputSchema).toMatchObject({ type: 'object', required: ['keyword'] })
    expect(Object.keys((plan?.inputSchema as { properties: object }).properties)).toEqual(
      expect.arrayContaining(['keyword', 'siteUrl', 'engine', 'from', 'to', 'days']),
    )
    expect(plan?.outputSchema).toMatchObject({ type: 'object' })
    expect(() => new AjvJsonSchemaValidator().getValidator(plan!.outputSchema as never)).not.toThrow()
  })

  it('lists the site inventory’s tools next to it', async () => {
    const listing = await seoListing()
    for (const name of ['search_console.crawl_site', 'search_console.site_pages', 'search_console.site_page', 'search_console.suggest_subpages']) {
      const tool = listing.get(name)
      expect(tool, name).toBeDefined()
      expect(() => new AjvJsonSchemaValidator().getValidator(tool!.outputSchema as never), name).not.toThrow()
    }
  })
})
