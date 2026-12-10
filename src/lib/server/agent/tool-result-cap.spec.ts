import { describe, expect, it } from 'vitest'
import { DURABLE_COST_SETTINGS, MAX_TOOL_RESULT_CHARS, toolResultText } from './durable-harness'

/** Assistant cost ÷10 (owner, 2026-12-10): what every model call re-sends stays bounded. */
describe('durable harness cost settings', () => {
  it('a small tool result is its JSON, unchanged', () => {
    expect(toolResultText({ a: 1 })).toBe('{"a":1}')
    expect(toolResultText(undefined)).toBe('null')
  })

  it('a large tool result is cut at the cap and says so, with the full size', () => {
    const big = { text: 'x'.repeat(MAX_TOOL_RESULT_CHARS * 2) }
    const full = JSON.stringify(big).length
    const out = toolResultText(big)
    expect(out.startsWith(JSON.stringify(big).slice(0, MAX_TOOL_RESULT_CHARS))).toBe(true)
    expect(out).toContain(`[result cut: the first ${MAX_TOOL_RESULT_CHARS} of ${full} characters are shown.`)
    expect(out.length).toBeLessThan(MAX_TOOL_RESULT_CHARS + 300)
  })

  it('compacts in the background from ~48k tokens and does not stack retries on the gateway’s', () => {
    expect(DURABLE_COST_SETTINGS).toEqual({
      compaction: { backgroundTokens: 64_000, keepRecentTokens: 16_000 },
      retry: { enabled: false },
    })
  })
})
