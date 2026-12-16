/**
 * eigenInference on Opper, as the mock gateway (scripts/mock-gateway.mjs) serves it: the shapes
 * the app sends on the opper pool (src/lib/server/llm/opper.ts, platform-ai.ts), kept pure so
 * they are unit-tested (mock-gateway-opper.spec.ts). The base is `<origin>/v3/compat`:
 * - chat + embeddings: OpenAI-compatible under the base (the shared chat/embeddings mocks);
 *   embeddings report their cost only in the `x-opper-cost` header, as Opper does;
 * - decisions: the Decisions body unchanged at `<base>/v1/systemone`; cost only in `x-opper-cost`;
 * - speech beside the compat API: `<origin>/v3/audio/transcriptions` (JSON, the audio as a data
 *   URL) → `{ text, usage.cost }`, and `<origin>/v3/audio/speech` (JSON) → `{ audio.b64_json, usage.cost }`.
 * Every answer names the model the request named (the opper pool's routes, model-pool.ts).
 */
import { mockDecision } from './mock-gateway-decisions.mjs'

export const OPPER_COMPAT_PREFIX = '/v3/compat'
export const OPPER_DECISIONS_PATH = `${OPPER_COMPAT_PREFIX}/v1/systemone`
export const OPPER_TRANSCRIPTIONS_PATH = '/v3/audio/transcriptions'
export const OPPER_SPEECH_PATH = '/v3/audio/speech'
export const OPPER_COST_HEADER = 'x-opper-cost'
export const MOCK_OPPER_EMBEDDING_COST_USD = 0.000002
export const MOCK_OPPER_STT_COST_USD = 0.0003
export const MOCK_OPPER_TTS_COST_USD = 0.0004
export const MOCK_OPPER_TRANSCRIPT = 'Mock transcript from Opper.'

/** A few bytes standing in for the mp3 Opper speaks (the app stores them as sent). */
const MOCK_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])

const bad = (/** @type {string} */ message) => ({ status: 400, headers: {}, body: { error: { message, code: 400 } } })

/** Decisions at `<base>/v1/systemone`: the decision model's answer with the cost moved to the header. */
/** @param {any} body @returns {{ status: number, headers: Record<string, string>, body: any }} */
export function mockOpperDecision(body) {
  const { status, body: answer } = mockDecision(body)
  if (status !== 200) return { status, headers: {}, body: answer }
  const { cost, ...usage } = answer.usage
  return {
    status,
    headers: { [OPPER_COST_HEADER]: String(cost) },
    body: { ...answer, model: body.model, usage, provider: 'Opper' },
  }
}

/** The cost header Opper puts on an embeddings answer (the body's usage has no cost). */
export function opperEmbeddingHeaders() {
  return { [OPPER_COST_HEADER]: String(MOCK_OPPER_EMBEDDING_COST_USD) }
}

/** @param {any} body */
export function mockOpperTranscription(body) {
  if (!body || typeof body.model !== 'string' || !body.model) return bad('model is required')
  if (typeof body.audio !== 'string' || !/^data:audio\/[a-z0-9.+-]+;base64,./.test(body.audio)) {
    return bad('audio must be a base64 data URL with an audio media type')
  }
  return {
    status: 200,
    headers: {},
    body: { model: body.model, text: MOCK_OPPER_TRANSCRIPT, usage: { cost: MOCK_OPPER_STT_COST_USD } },
  }
}

/** @param {any} body */
export function mockOpperSpeech(body) {
  if (!body || typeof body.model !== 'string' || !body.model) return bad('model is required')
  if (typeof body.input !== 'string' || body.input === '') return bad('input is required')
  return {
    status: 200,
    headers: {},
    body: {
      model: body.model,
      audio: { b64_json: MOCK_MP3.toString('base64'), format: 'mp3' },
      usage: { cost: MOCK_OPPER_TTS_COST_USD },
    },
  }
}
