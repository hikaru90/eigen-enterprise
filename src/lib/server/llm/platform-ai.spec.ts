import { describe, expect, it } from 'vitest'
import { PLATFORM_AI_PROVIDERS as FLEET_PLATFORM_AI_PROVIDERS } from '../../../../ee/src/fleet/protocol'
import { platformAiV1 } from '../../../../ee/src/fleet/protocol'
import { PLATFORM_AI_ENV, PLATFORM_AI_PROVIDER, PLATFORM_AI_PROVIDERS, PLATFORM_AI_PROVIDER_ENV, PLATFORM_AI_USAGE_TAG_ENV, readPlatformAiConfig } from './platform-ai'

const full = {
  PLATFORM_LLM_BASE_URL: 'https://llm.example.test/api/v1/',
  PLATFORM_LLM_API_KEY: 'sk-platform',
  PLATFORM_LLM_MODEL_CHAT: 'vendor/chat-1',
  PLATFORM_LLM_MODEL_EMBEDDING: 'vendor/embed-1',
  PLATFORM_LLM_PROVIDER: 'opper',
}

describe('readPlatformAiConfig', () => {
  it('names the four os secrets ee writes from the fleet platformAi', () => {
    expect(Object.values(PLATFORM_AI_ENV)).toEqual([
      'PLATFORM_LLM_BASE_URL',
      'PLATFORM_LLM_API_KEY',
      'PLATFORM_LLM_MODEL_CHAT',
      'PLATFORM_LLM_MODEL_EMBEDDING',
    ])
  })

  it('none set → null (a self-hosted box: no platform AI)', () => {
    expect(readPlatformAiConfig({})).toBeNull()
    expect(readPlatformAiConfig({ PLATFORM_LLM_API_KEY: '  ' })).toBeNull()
  })

  it('the self-hosted BYOK env (LLM_BASE_URL + LLM_API_KEY) is not the platform AI', () => {
    expect(
      readPlatformAiConfig({ LLM_BASE_URL: 'https://gw.example.test/v1', LLM_API_KEY: 'byok' }),
    ).toBeNull()
  })

  it('all four set → the config, base URL without a trailing slash', () => {
    expect(readPlatformAiConfig(full)).toEqual({
      baseUrl: 'https://llm.example.test/api/v1',
      apiKey: 'sk-platform',
      modelChat: 'vendor/chat-1',
      modelEmbedding: 'vendor/embed-1',
      provider: 'opper',
      usageTag: null,
    })
  })

  it('the usage tag at the provider: PLATFORM_LLM_USAGE_TAG (fleet platformAi.usageTag), optional', () => {
    expect(PLATFORM_AI_USAGE_TAG_ENV).toBe('PLATFORM_LLM_USAGE_TAG')
    expect(readPlatformAiConfig({ ...full, PLATFORM_LLM_USAGE_TAG: ' box-7.acme_1 ' })?.usageTag).toBe('box-7.acme_1')
    expect(readPlatformAiConfig({ ...full, PLATFORM_LLM_USAGE_TAG: '' })?.usageTag).toBeNull()
  })

  it('a usage tag the fleet protocol would not send fails loud at read (Opper answers 400 to a malformed tag)', () => {
    for (const bad of ['a:b', 'a,b', 'a b', 'x'.repeat(65)]) {
      expect(platformAiV1.shape.usageTag.safeParse(bad).success).toBe(false)
      expect(() => readPlatformAiConfig({ ...full, PLATFORM_LLM_USAGE_TAG: bad })).toThrow(/PLATFORM_LLM_USAGE_TAG/)
    }
  })

  it('a usage tag alone is not a platform AI: ignored when none of the four are set', () => {
    expect(readPlatformAiConfig({ PLATFORM_LLM_USAGE_TAG: 'box-7' })).toBeNull()
  })

  it('who serves it: PLATFORM_LLM_PROVIDER, Opper only, as the fleet protocol names it (owner 2026-12-16)', () => {
    expect(PLATFORM_AI_PROVIDER_ENV).toBe('PLATFORM_LLM_PROVIDER')
    expect(PLATFORM_AI_PROVIDERS).toEqual(['opper'])
    expect(PLATFORM_AI_PROVIDERS).toEqual([...FLEET_PLATFORM_AI_PROVIDERS])
    expect(readPlatformAiConfig({ ...full, PLATFORM_LLM_PROVIDER: ' opper ' })?.provider).toBe('opper')
  })

  it('no PLATFORM_LLM_PROVIDER fails loud at start: never a default, never OpenRouter', () => {
    expect(() => readPlatformAiConfig({ ...full, PLATFORM_LLM_PROVIDER: undefined })).toThrow(/PLATFORM_LLM_PROVIDER is not set/)
    expect(() => readPlatformAiConfig({ ...full, PLATFORM_LLM_PROVIDER: '' })).toThrow(/PLATFORM_LLM_PROVIDER is not set/)
  })

  it('OpenRouter or an unknown provider fails loud at read, naming it', () => {
    expect(() => readPlatformAiConfig({ ...full, PLATFORM_LLM_PROVIDER: 'openrouter' })).toThrow(
      /PLATFORM_LLM_PROVIDER "openrouter" is not a provider eigenInference runs on \(opper;/,
    )
    expect(() => readPlatformAiConfig({ ...full, PLATFORM_LLM_PROVIDER: 'eurouter' })).toThrow(
      /PLATFORM_LLM_PROVIDER "eurouter" is not a provider eigenInference runs on/,
    )
  })

  it('a provider alone is not a platform AI: it is ignored when none of the four are set', () => {
    expect(readPlatformAiConfig({ PLATFORM_LLM_PROVIDER: 'opper' })).toBeNull()
  })

  it('partial → throws naming the missing ones', () => {
    expect(() =>
      readPlatformAiConfig({ ...full, PLATFORM_LLM_API_KEY: undefined, PLATFORM_LLM_MODEL_EMBEDDING: '' }),
    ).toThrow(/PLATFORM_LLM_API_KEY, PLATFORM_LLM_MODEL_EMBEDDING are not set/)
    expect(() => readPlatformAiConfig({ ...full, PLATFORM_LLM_MODEL_CHAT: '' })).toThrow(
      /PLATFORM_LLM_MODEL_CHAT is not set/,
    )
  })

  it('is a declared provider kind of its own, not one of the BYOK provider ids', () => {
    expect(PLATFORM_AI_PROVIDER).toBe('platform')
  })
})
