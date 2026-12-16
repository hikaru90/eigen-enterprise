import { describe, expect, it } from 'vitest'
import { MOCK_DECISION_COST_USD } from './mock-gateway-decisions.mjs'
import {
  MOCK_OPPER_EMBEDDING_COST_USD,
  MOCK_OPPER_STT_COST_USD,
  MOCK_OPPER_TRANSCRIPT,
  MOCK_OPPER_TTS_COST_USD,
  OPPER_COST_HEADER,
  OPPER_DECISIONS_PATH,
  OPPER_SPEECH_PATH,
  OPPER_TRANSCRIPTIONS_PATH,
  mockOpperDecision,
  mockOpperSpeech,
  mockOpperTranscription,
  opperEmbeddingHeaders,
} from './mock-gateway-opper.mjs'

describe('mock gateway: eigenInference on Opper (src/lib/server/llm/opper.ts shapes)', () => {
  it('serves the paths opper.ts derives from a `<origin>/v3/compat` base', () => {
    expect(OPPER_DECISIONS_PATH).toBe('/v3/compat/v1/systemone')
    expect(OPPER_TRANSCRIPTIONS_PATH).toBe('/v3/audio/transcriptions')
    expect(OPPER_SPEECH_PATH).toBe('/v3/audio/speech')
  })

  it('decisions: the Decisions answer for the Opper model, cost only in x-opper-cost', () => {
    const out = mockOpperDecision({
      model: 'ovhcloud/clef-flash',
      state: 'Mail text [mock-decide:a=no@0.4]',
      questions: { a: { type: 'choice', instructions: 'Which?', criteria: { yes: 'y', no: 'n' } } },
    })
    expect(out.status).toBe(200)
    expect(out.headers).toEqual({ [OPPER_COST_HEADER]: String(MOCK_DECISION_COST_USD) })
    expect(out.body.model).toBe('ovhcloud/clef-flash')
    expect(out.body.answers.a).toMatchObject({ type: 'choice', choice: 'no', confidence: 0.4 })
    expect(out.body.usage).not.toHaveProperty('cost')
  })

  it('decisions: a malformed body is a 400 with no cost header', () => {
    expect(mockOpperDecision({ model: 'ovhcloud/clef-flash', state: 's', questions: {} })).toMatchObject({
      status: 400,
      headers: {},
    })
  })

  it('embeddings: the cost rides the x-opper-cost header', () => {
    expect(opperEmbeddingHeaders()).toEqual({ [OPPER_COST_HEADER]: String(MOCK_OPPER_EMBEDDING_COST_USD) })
  })

  it('transcriptions: JSON with a data-URL audio → { text, usage.cost }', () => {
    const out = mockOpperTranscription({
      model: 'mistral/voxtral-mini-transcribe-3-0',
      audio: `data:audio/webm;base64,${Buffer.from('abc').toString('base64')}`,
      language: 'de',
    })
    expect(out).toEqual({
      status: 200,
      headers: {},
      body: { model: 'mistral/voxtral-mini-transcribe-3-0', text: MOCK_OPPER_TRANSCRIPT, usage: { cost: MOCK_OPPER_STT_COST_USD } },
    })
    expect(mockOpperTranscription({ model: 'm', input_audio: { data: 'x', format: 'wav' } }).status).toBe(400)
  })

  it('speech: JSON in → base64 audio + usage.cost', () => {
    const out = mockOpperSpeech({ model: 'mistral/voxtral-mini-tts-3-0', input: 'Hallo' })
    expect(out.status).toBe(200)
    expect(out.body.model).toBe('mistral/voxtral-mini-tts-3-0')
    expect(Buffer.from(out.body.audio.b64_json, 'base64').length).toBeGreaterThan(0)
    expect(out.body.usage).toEqual({ cost: MOCK_OPPER_TTS_COST_USD })
    expect(mockOpperSpeech({ model: 'm', input: '' }).status).toBe(400)
  })
})
