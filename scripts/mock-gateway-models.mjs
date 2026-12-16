/**
 * `GET <base>/models` on the mock gateway (scripts/mock-gateway.mjs): the OpenAI v1 model list a
 * company's own endpoint answers, which the app routes the pool by (src/lib/server/llm/endpoint-models.ts).
 * Under Opper's compat base (`/v3/compat`) it lists the pool's Opper routes (every slot); under
 * `/v1` (OpenRouter-shaped) the pool's OpenRouter routes (chat and embeddings only). Kept equal to
 * model-pool.ts by mock-gateway-models.spec.ts.
 */

export const MOCK_OPPER_MODEL_IDS = [
  'mistral/deepseek-v4-1-flash-1017',
  'azure/gpt-5-mini',
  'alibaba:eu/qwen3.8-flash',
  'mistral:eu/mistral-large-4',
  'mistral/voxtral-mini-transcribe-3-0',
  'mistral/voxtral-mini-tts-3-0',
  'ovhcloud/clef-flash',
  'ovhcloud/Qwen3-Embedding-8B',
]

export const MOCK_OPENROUTER_MODEL_IDS = [
  '~deepseek/deepseek-flash-latest',
  'openai/gpt-5-mini',
  'qwen/qwen3.8-flash',
  'mistralai/mistral-large-4-0',
  'qwen/qwen3-embedding-8b',
]

/** The model list for a request path, or null when the path is not a models list. @param {string} url */
export function mockModelList(url) {
  if (url === '/v3/compat/models') return { object: 'list', data: MOCK_OPPER_MODEL_IDS.map((id) => ({ id, object: 'model' })) }
  if (url === '/v1/models') return { object: 'list', data: MOCK_OPENROUTER_MODEL_IDS.map((id) => ({ id, object: 'model' })) }
  return null
}
