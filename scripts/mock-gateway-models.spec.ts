import { describe, expect, it } from 'vitest'
import { MODEL_POOL } from '../src/lib/server/llm/model-pool'
import { MOCK_OPENROUTER_MODEL_IDS, MOCK_OPPER_MODEL_IDS, mockModelList } from './mock-gateway-models.mjs'

describe('mock gateway model lists (GET <base>/models)', () => {
  it('lists exactly the pool routes per namespace', () => {
    const routes = (p: 'opper' | 'openrouter') => MODEL_POOL.flatMap((m) => (m.routes[p] ? [m.routes[p]] : [])).sort()
    expect([...MOCK_OPPER_MODEL_IDS].sort()).toEqual(routes('opper'))
    expect([...MOCK_OPENROUTER_MODEL_IDS].sort()).toEqual(routes('openrouter'))
  })

  it('answers in the OpenAI v1 shape under each base, and nothing elsewhere', () => {
    expect(mockModelList('/v3/compat/models')?.data).toContainEqual({ id: 'ovhcloud/clef-flash', object: 'model' })
    expect(mockModelList('/v1/models')?.data).toContainEqual({ id: 'qwen/qwen3-embedding-8b', object: 'model' })
    expect(mockModelList('/v1/chat/completions')).toBeNull()
  })
})
