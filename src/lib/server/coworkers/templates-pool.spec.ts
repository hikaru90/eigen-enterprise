import { describe, expect, it } from 'vitest'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { chatModels, isPoolModel } from '$lib/server/llm/model-pool'

/**
 * The co-workers module reaches the model pool through the host (agentRuntimeOf(ctx).models); that
 * its templates suggest models of the real pool is the core's check. The templates are the locked
 * bundle's (hikaru90/ee-mod-coworkers, modules.lock.json), read through its coworkers.templates tool.
 */
async function templates(): Promise<Array<{ id: string; suggestedModelId: string }>> {
  const tools = (await (await loadOfficialDefinition('coworkers')).tools({})) as ToolDescriptor[]
  const tool = tools.find((t) => t.name === 'coworkers.templates')
  if (!tool) throw new Error('the locked coworkers bundle has no coworkers.templates tool')
  const out = (await tool.handler({} as ToolContext, {})) as { templates: Array<{ id: string; suggestedModelId: string }> }
  return out.templates
}

describe('co-worker templates and the model pool', () => {
  it('every template suggests a chat model of the vetted pool', async () => {
    const list = await templates()
    expect(list.length).toBeGreaterThan(0)
    for (const t of list) expect(isPoolModel('chat', t.suggestedModelId), `${t.id}: ${t.suggestedModelId}`).toBe(true)
  })
  it("the pool's chat models include the eigenInference pick co-workers store", () => {
    expect(chatModels().map((m) => m.id)).toContain('~deepseek/deepseek-flash-latest')
  })
})
