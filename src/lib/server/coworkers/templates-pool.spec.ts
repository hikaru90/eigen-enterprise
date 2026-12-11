import { describe, expect, it } from 'vitest'
import { chatModels, isPoolModel } from '$lib/server/llm/model-pool'
import { COWORKER_TEMPLATES } from '../../../../modules/coworkers/server/templates'

/**
 * The co-workers module reaches the model pool through the host (agentRuntimeOf(ctx).models); that
 * its templates suggest models of the real pool is the core's check (moved from the module's
 * service.spec when co-workers went onto the SDK).
 */
describe('co-worker templates and the model pool', () => {
  it('every template suggests a chat model of the vetted pool', () => {
    for (const t of COWORKER_TEMPLATES) expect(isPoolModel('chat', t.suggestedModelId), `${t.id}: ${t.suggestedModelId}`).toBe(true)
  })
  it("the pool's chat models include the eigenInference pick co-workers store", () => {
    expect(chatModels().map((m) => m.id)).toContain('~deepseek/deepseek-flash-latest')
  })
})
