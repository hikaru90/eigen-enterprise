import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { m } from '$lib/paraglide/messages.js'
import { DICTATION_MISSING_MESSAGE } from '$lib/voice/dictation-readiness'
import SpeechStatus from './speech-status.svelte'

const liveModels = [
  {
    feature: 'dictation' as const,
    model: 'mistral/voxtral-mini-transcribe-3-0',
    endpoints: 2,
    providers: ['api.opper.ai', 'gw.example'],
  },
  { feature: 'voice' as const, model: 'mistral/voxtral-mini-tts-3-0', endpoints: 1, providers: ['api.opper.ai'] },
]

describe('speech-status.svelte', () => {
  it('on the own key says plainly that speech runs through the company’s endpoint', async () => {
    render(SpeechStatus, { dictation: { ready: true }, models: liveModels, providerLabel: null })
    await expect
      .element(page.getByTestId('speech-status'))
      .toHaveTextContent('through the company’s endpoint')
    await expect.element(page.getByTestId('speech-dictation')).toHaveTextContent('Ready')
  })

  it('names what dictation is missing', async () => {
    render(SpeechStatus, { providerLabel: null,
      dictation: { ready: false, missing: 'endpoint_key' },
      models: liveModels,
    })
    await expect
      .element(page.getByTestId('speech-dictation'))
      .toHaveTextContent(DICTATION_MISSING_MESSAGE.endpoint_key)
  })

  it('shows each model’s live endpoints, and loudly when a model has none', async () => {
    render(SpeechStatus, { providerLabel: null,
      dictation: { ready: true },
      models: [
        liveModels[0]!,
        {
          feature: 'voice' as const,
          model: 'mistral/voxtral-mini-tts-3-0',
          endpoints: 0,
          providers: [],
        },
      ],
    })
    await expect
      .element(page.getByTestId('speech-model-dictation'))
      .toHaveTextContent('2 providers (api.opper.ai, gw.example)')
    const voice = page.getByTestId('speech-model-voice')
    await expect.element(voice).toHaveTextContent(m.settings_speech_no_providers())
    await expect.element(voice).toHaveAttribute('role', 'alert')
  })

  it('a failed check says it could not check, never "fine"', async () => {
    render(SpeechStatus, { providerLabel: null,
      dictation: { ready: true },
      models: [
        {
          feature: 'dictation' as const,
          model: 'mistral/voxtral-mini-transcribe-3-0',
          error: 'The company endpoint answered 503',
        },
      ],
    })
    await expect
      .element(page.getByTestId('speech-model-dictation'))
      .toHaveTextContent('Couldn’t check: The company endpoint answered 503')
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Couldn’t check: The company endpoint answered 503')
    await expect
      .element(page.getByRole('button', { name: 'Copy agent instructions' }))
      .toBeInTheDocument()
  })

  it('on eigenInference it names eigenInference, never the provider behind it', async () => {
    render(SpeechStatus, { providerLabel: 'eigenInference', dictation: { ready: true }, models: [] })
    await expect.element(page.getByTestId('speech-status')).toHaveTextContent('run on eigenInference, like every other model')
  })
})
