import { describe, expect, it } from 'vitest'
import { chosenMicrophoneMessage } from './microphone'
import { VOICE_FAILURE_TEXT, voiceFailureMessage } from './voice-failure-message'

describe('voiceFailureMessage', () => {
  it('maps each local failure to its plain sentence', () => {
    expect(voiceFailureMessage({ reason: 'permission', retryable: false })).toBe(VOICE_FAILURE_TEXT.permission)
    expect(voiceFailureMessage({ reason: 'empty', retryable: true })).toBe(VOICE_FAILURE_TEXT.empty)
  })

  it('a recording that ended early says that the audio so far is kept, when it is', () => {
    expect(voiceFailureMessage({ reason: 'interrupted', retryable: true })).toBe('The recording was interrupted. What you said until then is kept.')
    expect(voiceFailureMessage({ reason: 'recorder', retryable: true })).toBe('The recording was interrupted. What you said until then is kept.')
    expect(voiceFailureMessage({ reason: 'interrupted', retryable: false })).toBe(VOICE_FAILURE_TEXT.interrupted)
  })

  it("shows the server's words only for an actionable 400 or 503", () => {
    expect(voiceFailureMessage({ reason: 'request', status: 400, detail: 'clip too large', retryable: true })).toBe('clip too large')
    expect(voiceFailureMessage({ reason: 'request', status: 503, detail: 'Set up the AI provider', retryable: true })).toBe(
      'Set up the AI provider',
    )
    expect(voiceFailureMessage({ reason: 'request', status: 502, detail: 'LLM STT HTTP 500: …', retryable: true })).toBe(
      VOICE_FAILURE_TEXT.transcribe,
    )
    expect(voiceFailureMessage({ reason: 'request', detail: 'Failed to fetch', retryable: true })).toBe(VOICE_FAILURE_TEXT.transcribe)
  })

  it('a chosen microphone that will not open is named, with where to choose another', () => {
    expect(voiceFailureMessage({ reason: 'chosen-microphone', detail: 'USB Headset', retryable: false })).toBe(
      chosenMicrophoneMessage('USB Headset'),
    )
    expect(voiceFailureMessage({ reason: 'chosen-microphone', retryable: false })).toBe(chosenMicrophoneMessage(null))
  })
})
