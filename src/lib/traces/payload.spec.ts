import { describe, expect, it } from 'vitest'
import { HUB_SPAN_KEYS } from './payload'

// The span builder's own specs moved with it into the traces module (modules/traces/spans.spec.ts).

describe('the e2e journey’s copy of the Tier A keys (src/routes/e2e/traces-phone-home.e2e.ts)', () => {
  it('equals hubSpanV1’s keys', async () => {
    const { readFile } = await import('node:fs/promises')
    const src = await readFile(new URL('../../routes/e2e/traces-phone-home.e2e.ts', import.meta.url), 'utf8')
    const block = /const TIER_A_KEYS = \[([^\]]+)\]/.exec(src)![1]!
    expect(block.match(/'([a-z_]+)'/g)!.map((k) => k.slice(1, -1))).toEqual([...HUB_SPAN_KEYS])
  })
})
