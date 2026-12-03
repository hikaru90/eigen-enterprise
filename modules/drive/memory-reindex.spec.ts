import { describe, expect, it, vi } from 'vitest'
import { DRIVE_MEMORY_REINDEX_JOB } from '$lib/server/job-queue/constants'
import { createMemoryReindexHook, runMemoryReindexJob } from './memory-reindex'

const saved = { id: 'f-1', ownerId: 'alice', sha256: 'a'.repeat(64) }

describe('drive: Memory re-indexes a saved document after the response, through the job queue', () => {
  it('queues the re-index for a file Memory knows, and never runs it inline', async () => {
    const enqueue = vi.fn(async () => ({ enqueued: true as const, jobId: 'j-1' }))
    const reindex = vi.fn()
    const hook = createMemoryReindexHook({ linked: async () => true, enqueue })
    await hook(saved)
    expect(reindex).not.toHaveBeenCalled()
    expect(enqueue).toHaveBeenCalledTimes(1)
    const [input] = enqueue.mock.calls[0]! as unknown as [Record<string, unknown>]
    expect(input).toMatchObject({
      userId: 'alice',
      jobType: DRIVE_MEMORY_REINDEX_JOB,
      payload: { fileId: 'f-1' },
      // The same content queued twice is one job; new content is a new job (a running one may have read the old).
      dedupeKey: `drive-memory-reindex:f-1:${'a'.repeat(64)}`,
    })
    expect(input.runAfter).toBeInstanceOf(Date)
    expect(input.maxAttempts).toBeGreaterThanOrEqual(3)
  })

  it('queues nothing for a file that is no Memory document', async () => {
    const enqueue = vi.fn()
    await createMemoryReindexHook({ linked: async () => false, enqueue })(saved)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('a failure to queue is loud: the save reports it instead of losing the re-index quietly', async () => {
    const hook = createMemoryReindexHook({
      linked: async () => true,
      enqueue: async () => {
        throw new Error('queue down')
      },
    })
    await expect(hook(saved)).rejects.toThrow('queue down')
  })

  it('the job re-indexes the payload file as its owner; a failure throws so the queue retries and logs it', async () => {
    const reindex = vi.fn(async () => {})
    await runMemoryReindexJob({ jobType: DRIVE_MEMORY_REINDEX_JOB, userId: 'alice', payload: { fileId: 'f-1' } }, reindex)
    expect(reindex).toHaveBeenCalledWith('f-1', 'alice')
    const failing = vi.fn(async () => {
      throw new Error('db gone')
    })
    await expect(
      runMemoryReindexJob({ jobType: DRIVE_MEMORY_REINDEX_JOB, userId: 'alice', payload: { fileId: 'f-1' } }, failing),
    ).rejects.toThrow('db gone')
  })

  it('refuses a job without its file or person loudly', async () => {
    const reindex = vi.fn()
    await expect(runMemoryReindexJob({ jobType: DRIVE_MEMORY_REINDEX_JOB, payload: {} , userId: 'alice' }, reindex)).rejects.toThrow(/fileId/)
    await expect(runMemoryReindexJob({ jobType: DRIVE_MEMORY_REINDEX_JOB, payload: { fileId: 'f' } }, reindex)).rejects.toThrow(/person/)
    expect(reindex).not.toHaveBeenCalled()
  })
})
