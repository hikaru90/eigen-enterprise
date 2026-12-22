import { activityProviderForLlmConfig } from '$lib/server/activity/gateway-providers'
import { logActivityCall } from '$lib/server/activity/log-call'
import { getDb } from '$lib/server/db'
import { gatewayHostFromBaseUrl, gatewayReportedCostUsdForLog } from '$lib/server/llm/llm-client'
import { assertEndpointHostAllowed } from '$lib/server/llm/llm-config-guard'
import type { ResolvedLlmConfig } from '$lib/server/llm/types'

export type ProviderTestResult =
  | { ok: true; model: string; latencyMs: number }
  | { ok: false; error: string }

const PROVIDER_TEST_TIMEOUT_MS = 15_000

/**
 * The model the pre-save provider test sends: the credentials under test must stand alone
 * (deployment env must not silently complete them).
 */
function modelForTest(config: ResolvedLlmConfig): string {
  const model = config.modelChat?.trim()
  if (!model) {
    throw new Error(`No chat model configured for this ${config.provider} credential.`)
  }
  return model
}

/**
 * Proves a provider credential actually works BEFORE it is saved: one real 1-token chat
 * completion against the gateway, single attempt (a test must be fast, not retried),
 * activity-logged like every other gateway call so the cost shows up.
 */
export async function testLlmProviderConnection(
  userId: string,
  config: ResolvedLlmConfig,
): Promise<ProviderTestResult> {
  const db = getDb()
  const activityProvider = activityProviderForLlmConfig(config.provider)
  const gatewayHost = gatewayHostFromBaseUrl(config.baseUrl)
  const startedAt = Date.now()

  try {
    assertEndpointHostAllowed(config.baseUrl)
    const model = modelForTest(config)
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      signal: AbortSignal.timeout(PROVIDER_TEST_TIMEOUT_MS),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        temperature: 0,
      }),
    })

    const text = await res.text()
    let json: unknown
    try {
      json = JSON.parse(text) as unknown
    } catch {
      json = { raw: text }
    }

    const latencyMs = Date.now() - startedAt
    if (!res.ok) {
      const detail =
        typeof json === 'object' && json && 'error' in json
          ? JSON.stringify((json as { error?: unknown }).error)
          : text.slice(0, 300)
      await logActivityCall(db, userId, {
        provider: activityProvider,
        gatewayHost,
        task: 'setup.provider_test',
        model,
        operation: 'llm.chat.provider-test.error',
        baseCostUsd: 0,
        context: 'provider connection test',
        errorMessage: `HTTP ${res.status}: ${detail}`,
        durationMs: latencyMs,
      })
      return { ok: false, error: `Provider test failed (HTTP ${res.status}): ${detail}` }
    }

    await logActivityCall(db, userId, {
      provider: activityProvider,
      gatewayHost,
      task: 'setup.provider_test',
      model,
      operation: 'llm.chat.provider-test.success',
      baseCostUsd: gatewayReportedCostUsdForLog(json),
      context: 'provider connection test',
      durationMs: latencyMs,
    })
    return { ok: true, model, latencyMs }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `Provider test failed: ${message}` }
  }
}
