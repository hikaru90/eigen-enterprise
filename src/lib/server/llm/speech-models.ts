import type { SpeechModelStatus } from '$lib/voice/dictation-readiness'
import type { CompanyAiView } from './company-ai-settings'

export type { SpeechFeature, SpeechModelStatus } from '$lib/voice/dictation-readiness'

/**
 * Settings → AI provider, "Speech" on the company's own key: whether the endpoint serves the
 * speech models the company runs on. dictation = speech to text (`stt-client.ts`); voice = the
 * assistant speaking (`tts-client.ts`). The endpoint's own model list (`GET /models`,
 * endpoint-models.ts) is the check: a model it does not list fails every call, and a list that
 * could not be read is shown as such, never as fine. On eigenInference no speech model is named
 * (wish 60bd7be2): their health is the hosting's to watch.
 */
export function speechModelStatuses(ai: CompanyAiView): SpeechModelStatus[] {
  const features = [
    ['stt', 'dictation'],
    ['tts', 'voice'],
  ] as const
  return features.map(([slot, feature]) => {
    const choice = ai.slots.find((s) => s.slot === slot)
    if (!choice) throw new Error(`The company AI view has no ${slot} slot.`)
    if (ai.endpointError) return { feature, model: choice.model, error: ai.endpointError }
    return choice.available
      ? { feature, model: choice.model, endpoints: 1, providers: [ai.providerLabel] }
      : { feature, model: choice.model, endpoints: 0, providers: [] }
  })
}
