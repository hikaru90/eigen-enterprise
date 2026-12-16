import { describe, expect, it, vi } from 'vitest'
// company-ai-settings (a type import here, erased) stays out; the env module is mocked for safety
vi.mock('$lib/server/env/private-env', () => ({ env: { DATABASE_URL: 'postgres://test@localhost:5433/test' } }))

import type { CompanyAiView, SlotChoice } from './company-ai-settings'
import { speechModelStatuses } from './speech-models'

function slot(name: SlotChoice['slot'], model: string, available: boolean): SlotChoice {
  return { slot: name, model, pick: null, options: [], available }
}

function view(over: Partial<CompanyAiView> = {}): CompanyAiView {
  return {
    useEigenInference: false,
    provider: 'endpoint',
    providerLabel: 'api.opper.ai',
    eigenInferenceAvailable: false,
    slots: [
      slot('chat', '~deepseek/deepseek-flash-latest', true),
      slot('stt', 'mistral/voxtral-mini-transcribe-3-0', true),
      slot('tts', 'mistral/voxtral-mini-tts-3-0', true),
      slot('decision', 'ovhcloud/clef-flash', true),
    ],
    embeddingModel: null,
    endpointError: null,
    ...over,
  }
}

describe('speechModelStatuses (the company endpoint lists the speech models, or every call fails)', () => {
  it('a speech model the endpoint lists is live there, named by the endpoint', () => {
    expect(speechModelStatuses(view())).toEqual([
      { feature: 'dictation', model: 'mistral/voxtral-mini-transcribe-3-0', endpoints: 1, providers: ['api.opper.ai'] },
      { feature: 'voice', model: 'mistral/voxtral-mini-tts-3-0', endpoints: 1, providers: ['api.opper.ai'] },
    ])
  })

  it('a speech model the endpoint does not list shows as dead (every call fails)', () => {
    const v = view({
      slots: [slot('stt', 'mistral/voxtral-mini-transcribe-3-0', false), slot('tts', 'mistral/voxtral-mini-tts-3-0', true)],
    })
    expect(speechModelStatuses(v)).toEqual([
      { feature: 'dictation', model: 'mistral/voxtral-mini-transcribe-3-0', endpoints: 0, providers: [] },
      { feature: 'voice', model: 'mistral/voxtral-mini-tts-3-0', endpoints: 1, providers: ['api.opper.ai'] },
    ])
  })

  it('a model list that could not be read is reported as such, never as fine', () => {
    const v = view({
      endpointError: 'The company endpoint answered 503 to https://x.example/v1/models, so its models are unknown.',
      slots: [slot('stt', 'mistral/voxtral-mini-transcribe-3-0', false), slot('tts', 'mistral/voxtral-mini-tts-3-0', false)],
    })
    expect(speechModelStatuses(v)).toEqual([
      { feature: 'dictation', model: 'mistral/voxtral-mini-transcribe-3-0', error: v.endpointError },
      { feature: 'voice', model: 'mistral/voxtral-mini-tts-3-0', error: v.endpointError },
    ])
  })

  it('a view without the speech slots is a bug: fails loud', () => {
    expect(() => speechModelStatuses(view({ slots: [] }))).toThrow(/no stt slot/)
  })
})
