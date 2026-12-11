import { describe, expect, it } from 'vitest'
import { coworkerModelOptions } from './model-options'

/** The pool's chat models come from the host (agentRuntimeOf(ctx).models.chatModels); a double here. */
const pool = () => [
  { id: '~deepseek/deepseek-flash-latest', note: 'fast', recommended: true },
  { id: 'openai/gpt-5-mini', note: 'small', recommended: false },
]

describe('coworkerModelOptions (wish cd140a7a)', () => {
  it('offers no model on eigenInference', () => {
    expect(coworkerModelOptions('eigeninference', pool)).toEqual([])
  })
  it("offers the pool's chat models on the company's own key", () => {
    const ids = coworkerModelOptions('byok', pool).map((o) => o.id)
    expect(ids).toEqual(['~deepseek/deepseek-flash-latest', 'openai/gpt-5-mini'])
  })
})
