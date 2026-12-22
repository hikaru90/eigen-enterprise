import { describe, expect, it } from 'vitest'
import { LlmNotConfiguredError } from './errors'
import {
  assertEndpointHostAllowed,
  assertNotDockerPlaceholderBaseUrl,
  DOCKER_PLACEHOLDER_LLM_BASE_URL,
  isDockerPlaceholderLlmBaseUrl,
  isRefusedEndpointHost,
  US_PROVIDER_REFUSED,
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

describe('assertEndpointHostAllowed (every US provider is refused)', () => {
  it('refuses openrouter.ai and its subdomains, however the host is written', () => {
    for (const url of ['https://openrouter.ai/api/v1', 'https://OpenRouter.ai./api/v1', 'https://eu.openrouter.ai/api/v1', ' http://openrouter.ai:443/v1 ']) {
      expect(() => assertEndpointHostAllowed(url), url).toThrow(US_PROVIDER_REFUSED)
      expect(() => assertEndpointHostAllowed(url), url).toThrow(LlmNotConfiguredError)
      expect(isRefusedEndpointHost(url), url).toBe(true)
    }
  })

  it('refuses the US providers, their EU regions and per-customer hosts included', () => {
    for (const url of [
      'https://api.openai.com/v1',
      'https://eu.api.openai.com/v1',
      'https://acme.openai.azure.com/openai/v1',
      'https://api.anthropic.com/v1',
      'https://generativelanguage.googleapis.com/v1beta/openai',
      'https://bedrock-runtime.eu-central-1.amazonaws.com/openai/v1',
      'https://api.groq.com/openai/v1',
      'https://api.x.ai/v1',
      'https://api.together.xyz/v1',
    ]) {
      expect(() => assertEndpointHostAllowed(url), url).toThrow(US_PROVIDER_REFUSED)
    }
  })

  it('decides by the host only: another host that names it passes', () => {
    for (const url of ['https://api.opper.ai/v3/compat', 'https://notopenrouter.ai/v1', 'https://api.mistral.ai/v1', 'https://api.eurouter.ai/v1', 'https://max.ai/v1', 'https://gw.example/openrouter.ai/v1', 'http://127.0.0.1:5199/v1']) {
      expect(() => assertEndpointHostAllowed(url), url).not.toThrow()
      expect(isRefusedEndpointHost(url), url).toBe(false)
    }
  })

  it('a base URL that is no URL fails loud', () => {
    expect(() => assertEndpointHostAllowed('gateway')).toThrow(/not a valid URL: gateway/)
    expect(isRefusedEndpointHost('')).toBe(false)
  })
})
