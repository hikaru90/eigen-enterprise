/**
 * `GET <base>/models` on the mock gateway (scripts/mock-gateway.mjs): the OpenAI v1 model list a
 * company's own endpoint answers, which the app routes the pool by (src/lib/server/llm/endpoint-models.ts).
 * Shaped like the real providers (checked live 2026-12-16): Opper's compat list (`/v3/compat/models`)
 * carries only chat and embedding models, its speech and decision models are only in its own
 * catalogue (`/v3/models`, paginated `{models, has_more, next_offset}`); under `/v1`
 * (OpenRouter-shaped) the pool's OpenRouter routes (chat and embeddings only). Kept equal to
 * model-pool.ts by mock-gateway-models.spec.ts.
 */

/** Opper routes its OpenAI v1 list carries (chat + embedding). */
export const MOCK_OPPER_COMPAT_MODEL_IDS = [
  'mistral/deepseek-v4-1-flash-1017',
  'azure/gpt-5-mini',
  'alibaba:eu/qwen3.8-flash',
  'mistral:eu/mistral-large-4',
  'ovhcloud/Qwen3-Embedding-8B',
]

/** Opper routes only its own catalogue carries (speech + decision). */
export const MOCK_OPPER_CATALOGUE_ONLY_IDS = ['mistral/voxtral-mini-transcribe-3-0', 'mistral/voxtral-mini-tts-3-0', 'ovhcloud/clef-flash']

export const MOCK_OPPER_MODEL_IDS = [...MOCK_OPPER_COMPAT_MODEL_IDS, ...MOCK_OPPER_CATALOGUE_ONLY_IDS]

export const MOCK_OPENROUTER_MODEL_IDS = [
  '~deepseek/deepseek-flash-latest',
  'openai/gpt-5-mini',
  'qwen/qwen3.8-flash',
  'mistralai/mistral-large-4-0',
  'qwen/qwen3-embedding-8b',
  'openai/text-embedding-3-small',
]

/** The model list for a request path (query included), or null when the path is not a models list. @param {string} url */
export function mockModelList(url) {
  const path = url.split('?')[0]
  if (path === '/v3/compat/models') return { object: 'list', data: MOCK_OPPER_COMPAT_MODEL_IDS.map((id) => ({ id, object: 'model' })) }
  if (path === '/v3/models') {
    const models = MOCK_OPPER_MODEL_IDS.map((id) => ({ id }))
    return { models, total: models.length, offset: 0, limit: models.length, has_more: false, next_offset: null }
  }
  if (path === '/v1/models') return { object: 'list', data: MOCK_OPENROUTER_MODEL_IDS.map((id) => ({ id, object: 'model' })) }
  return null
}
