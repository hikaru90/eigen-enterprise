import { describe, expect, it } from 'vitest'
import {
  assertNotDockerPlaceholderBaseUrl,
  DOCKER_PLACEHOLDER_LLM_BASE_URL,
  isDockerPlaceholderLlmBaseUrl,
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
