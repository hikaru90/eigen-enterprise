import { describe, expect, it, vi } from 'vitest'
import { getCurrentTraceGroupId, runWithTrace } from '$lib/server/activity/trace-context'

const seen: { trace: string | undefined }[] = []

vi.mock('$lib/server/auth/harness-account', () => ({ shouldScheduleDevCaptureEnrichWorker: async () => true }))
vi.mock('$lib/server/db', () => ({ withDbUser: async (_u: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('$lib/server/capture/sync-capture-enrich-queue', () => ({ syncCaptureEnrichQueue: async () => undefined }))
vi.mock('$lib/server/capture/enrich-queue-drain', () => ({
  drainCaptureEnrichQueue: async () => {
    seen.push({ trace: getCurrentTraceGroupId() })
    return 0
  },
}))

import { awaitCaptureEnrichWorkerIdle, scheduleCaptureEnrichWorker } from './capture-enrich-worker'

describe('scheduleCaptureEnrichWorker', () => {
  it('drains outside the trace of the capture that started it (each thought runs under its own cause)', async () => {
    await runWithTrace('2b1a0f9e-8d7c-4b6a-9f4e-3d2c1b0a9f8e', async () => scheduleCaptureEnrichWorker('u-trace'))
    await awaitCaptureEnrichWorkerIdle('u-trace')
    expect(seen).toEqual([{ trace: undefined }])
  })
})
