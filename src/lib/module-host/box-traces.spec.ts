import { describe, expect, it } from 'vitest'
import { moduleTick } from '$lib/server/job-queue/module-ticks'
import { officialBoxTraces } from './box-traces'

describe('ctx.traces (traces live only on the company’s own server)', () => {
  it('refuses a background pass, which only the 1.x exporter had: nothing is queued', () => {
    expect(() => officialBoxTraces().provideTick(async () => undefined)).toThrow(/never leave this server/)
    expect(moduleTick('traces')).toBeNull()
  })
})
