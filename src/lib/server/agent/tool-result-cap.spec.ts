import { describe, expect, it } from 'vitest'
import { DURABLE_COST_SETTINGS, MAX_TOOL_RESULT_CHARS, toolResultText } from './durable-harness'

/** Assistant cost ÷10 (owner, 2026-12-10): what every model call re-sends stays bounded. */
describe('durable harness cost settings', () => {
  it('a small tool result is its JSON, unchanged', () => {
    expect(toolResultText({ a: 1 })).toBe('{"a":1}')
    expect(toolResultText(undefined)).toBe('null')
  })

  it('a large tool result is shaped to the 8,000-character cap and says how to get more', () => {
    expect(MAX_TOOL_RESULT_CHARS).toBe(8_000)
    const big = { id: 'f1', text: 'x'.repeat(MAX_TOOL_RESULT_CHARS * 2) }
    const out = toolResultText(big)
    expect(out.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS)
    const lines = out.split('\n')
    expect(lines).toHaveLength(2)
    const shaped = JSON.parse(lines[0]!) as { id: string; text: string }
    expect(shaped.id).toBe('f1')
    expect(shaped.text.startsWith('x'.repeat(7_000))).toBe(true)
    expect(lines[1]).toContain(`of its ${JSON.stringify(big).length} characters`)
    expect(lines[1]).toContain('call the tool again narrower')
  })

  it('compacts in the background from ~48k tokens and does not stack retries on the gateway’s', () => {
    expect(DURABLE_COST_SETTINGS).toEqual({
      compaction: { backgroundTokens: 64_000, keepRecentTokens: 16_000 },
      retry: { enabled: false },
    })
  })
})
