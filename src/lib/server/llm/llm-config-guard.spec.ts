import { describe, expect, it } from 'vitest'
import { LlmNotConfiguredError } from './errors'
import {
  assertEndpointHostAllowed,
  assertNotDockerPlaceholderBaseUrl,
  DOCKER_PLACEHOLDER_LLM_BASE_URL,
  isDockerPlaceholderLlmBaseUrl,
  isRefusedEndpointHost,
  OPENROUTER_REFUSED,
} from './llm-config-guard'

describe('llm-config-guard', () => {
  it('detects example.com base URLs', () => {
    expect(isDockerPlaceholderLlmBaseUrl(DOCKER_PLACEHOLDER_LLM_BASE_URL)).toBe(true)
    expect(isDockerPlaceholderLlmBaseUrl('https://api.opper.ai/v3/compat')).toBe(false)
  })

  it('throws for placeholder base URL before HTTP', () => {
    expect(() => assertNotDockerPlaceholderBaseUrl(DOCKER_PLACEHOLDER_LLM_BASE_URL)).toThrow(/Docker placeholder/)
  })

  it('passes a real endpoint', () => {
    expect(() => assertNotDockerPlaceholderBaseUrl('https://api.eurouter.ai/v1')).not.toThrow()
  })
})

describe('assertEndpointHostAllowed (no data to the US: OpenRouter is refused)', () => {
  it('refuses openrouter.ai and its subdomains, however the host is written', () => {
    for (const url of ['https://openrouter.ai/api/v1', 'https://OpenRouter.ai./api/v1', 'https://eu.openrouter.ai/api/v1', ' http://openrouter.ai:443/v1 ']) {
      expect(() => assertEndpointHostAllowed(url), url).toThrow(OPENROUTER_REFUSED)
      expect(() => assertEndpointHostAllowed(url), url).toThrow(LlmNotConfiguredError)
      expect(isRefusedEndpointHost(url), url).toBe(true)
    }
  })

  it('decides by the host only: another host that names it passes', () => {
    for (const url of ['https://api.opper.ai/v3/compat', 'https://notopenrouter.ai/v1', 'https://gw.example/openrouter.ai/v1', 'http://127.0.0.1:5199/v1']) {
      expect(() => assertEndpointHostAllowed(url), url).not.toThrow()
      expect(isRefusedEndpointHost(url), url).toBe(false)
    }
  })

  it('a base URL that is no URL fails loud', () => {
    expect(() => assertEndpointHostAllowed('gateway')).toThrow(/not a valid URL: gateway/)
    expect(isRefusedEndpointHost('')).toBe(false)
  })
})
