import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModuleJob } from 'eigen-sdk/official'
import { officialTestContext } from 'eigen-sdk/official/test-kernel'
import { DRIVE_MEMORY_REINDEX_JOB } from './memory-reindex'

vi.mock('./index', () => ({ sealDriveBlobsAtStartup: async () => {} }))
const reindexMemoryDocument = vi.fn(async (_fileId: string, _ownerId: string) => {})

const { default: drive } = await import('./official')

/** The host's job queue as Drive sees it (ctx.jobs): handlers by module and type. */
function jobsDouble() {
  const handlers = new Map<string, (job: ModuleJob) => Promise<void>>()
  return {
    handlers,
    jobs: {
      enqueue: async () => ({ enqueued: true as const, jobId: 'j1' }),
      provideHandler: (moduleId: string, jobType: string, handler: (job: ModuleJob) => Promise<void>) => {
        handlers.set(`${moduleId}:${jobType}`, handler)
        return () => handlers.delete(`${moduleId}:${jobType}`)
      },
    },
  }
}

const ctxWith = (jobs: ReturnType<typeof jobsDouble>['jobs']) =>
  ({
    ...officialTestContext({ moduleId: 'drive' }),
    jobs,
    hub: { background: { provideTick: () => () => {} } },
    brainIntake: { provideBackfill: () => () => {} },
    // Memory's documents, as the core's module host injects them (ctx.memoryDocuments).
    memoryDocuments: { isMemoryDocument: async () => true, reindexMemoryDocument },
  }) as never

afterEach(() => drive.stop())

describe('drive official module: the Memory re-index job', () => {
  it('start() provides the handler the queue runs; stop() takes it back', async () => {
    const { jobs, handlers } = jobsDouble()
    drive.start(ctxWith(jobs))
    const handler = handlers.get(`drive:${DRIVE_MEMORY_REINDEX_JOB}`)
    expect(handler).toBeDefined()
    await handler!({ jobType: DRIVE_MEMORY_REINDEX_JOB, userId: 'alice', payload: { fileId: 'f-1' } })
    expect(reindexMemoryDocument).toHaveBeenCalledWith('f-1', 'alice')
    drive.stop()
    expect(handlers.has(`drive:${DRIVE_MEMORY_REINDEX_JOB}`)).toBe(false)
  })
})
