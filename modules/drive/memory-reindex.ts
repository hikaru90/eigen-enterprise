/**
 * Memory re-indexes a Drive document after its content changed (the editor's
 * save, an upload over it). Reading and re-tokenising a document is not part
 * of answering the save: the save only queues it (one row in the job queue,
 * when Memory knows the file), and the queue runs it after the response —
 * failures are logged by the drain and retried with backoff there.
 */
import type { ModuleJob, ModuleJobInput } from 'eigen-sdk/official'

/** The queue's job type (the core lists it for Drive: src/lib/module-host/official-sdk.ts MODULE_JOB_TYPES; a value of the queue's job-type enum). */
export const DRIVE_MEMORY_REINDEX_JOB = 'drive_memory_reindex'

export type SavedContent = { id: string; ownerId: string; sha256: string }

export function createMemoryReindexHook(deps: {
  /** Whether a Memory document is this file (else there is nothing to re-index). */
  linked: (fileId: string, ownerId: string) => Promise<boolean>
  enqueue: (input: ModuleJobInput) => Promise<unknown>
}): (file: SavedContent) => Promise<void> {
  return async (file) => {
    if (!(await deps.linked(file.id, file.ownerId))) return
    await deps.enqueue({
      userId: file.ownerId,
      jobType: DRIVE_MEMORY_REINDEX_JOB,
      runAfter: new Date(),
      // Rapid saves of the same bytes queue once; new bytes queue again (a running job may have read the old).
      dedupeKey: `drive-memory-reindex:${file.id}:${file.sha256}`,
      payload: { fileId: file.id },
      maxAttempts: 5,
    })
  }
}

/** The queued job: re-index the payload's file as the row's person. Throws so the queue logs and retries. */
export async function runMemoryReindexJob(
  job: ModuleJob,
  reindex: (fileId: string, ownerId: string) => Promise<void>,
): Promise<void> {
  const fileId = job.payload.fileId
  if (typeof fileId !== 'string' || fileId === '')
    throw new Error(`${DRIVE_MEMORY_REINDEX_JOB}: the job has no fileId in its payload`)
  if (!job.userId) throw new Error(`${DRIVE_MEMORY_REINDEX_JOB}: the job names no person for file ${fileId}`)
  await reindex(fileId, job.userId)
}
