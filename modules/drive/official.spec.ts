import { afterEach, describe, expect, it, vi } from 'vitest'
import { DRIVE_MEMORY_REINDEX_JOB } from '$lib/server/job-queue/constants'
import { runModuleJob } from '$lib/server/job-queue/module-jobs'

vi.mock('./index', () => ({ sealDriveBlobsAtStartup: async () => {} }))
const reindexMemoryDocument = vi.fn(async () => {})
vi.mock('$lib/server/text-files/service', () => ({ reindexMemoryDocument }))

const { default: drive } = await import('./official')

afterEach(() => drive.stop())

describe('drive official module: the Memory re-index job', () => {
  it('start() provides the handler the queue runs; stop() takes it back', async () => {
    drive.start()
    await runModuleJob({ jobType: DRIVE_MEMORY_REINDEX_JOB, userId: 'alice', payload: { fileId: 'f-1' } })
    expect(reindexMemoryDocument).toHaveBeenCalledWith('f-1', 'alice')
    drive.stop()
    await expect(runModuleJob({ jobType: DRIVE_MEMORY_REINDEX_JOB, userId: 'alice', payload: { fileId: 'f-1' } })).rejects.toThrow(/no loaded module/)
  })
})
