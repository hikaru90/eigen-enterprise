/**
 * Job-queue jobs owned by an official module that is loaded from its bundle
 * (plan/phase-module-releases.md §10 step 5): the core must not import the
 * module, so the module provides its handler from `start()` and removes it in
 * `stop()`. The drain runs a module job through here; a job whose module is
 * not loaded fails loud (and is retried by the queue like any failed job).
 */
export type ModuleJob = {
  jobType: string
  payload: Record<string, unknown>
  /** The queue row's person (the drain passes the row; a per-person job such as Calendar's mail reading needs it). */
  userId?: string
}
export type ModuleJobHandler = (job: ModuleJob) => Promise<void>

const handlers = new Map<string, ModuleJobHandler>()

/** Provides the handler of `jobType`; returns the undo for the module's `stop()`. */
export function provideModuleJobHandler(jobType: string, handler: ModuleJobHandler): () => void {
  if (handlers.has(jobType)) throw new Error(`job type ${jobType} already has a module handler`)
  handlers.set(jobType, handler)
  return () => {
    if (handlers.get(jobType) === handler) handlers.delete(jobType)
  }
}

export async function runModuleJob(job: ModuleJob): Promise<void> {
  const handler = handlers.get(job.jobType)
  if (!handler) throw new Error(`no loaded module handles job type ${job.jobType}`)
  await handler(job)
}
