import { describe, expect, it } from 'vitest'
import { provideModuleJobHandler, runModuleJob } from './module-jobs'

describe('module job handlers', () => {
  it('runs the job with the handler the module provided while it is started', async () => {
    const seen: unknown[] = []
    const unprovide = provideModuleJobHandler('t_one', async (job) => {
      seen.push(job.payload)
    })
    await runModuleJob({ jobType: 't_one', payload: { a: 1 } })
    expect(seen).toEqual([{ a: 1 }])
    unprovide()
  })

  it('fails loud when no module handles the job type (the module is not loaded)', async () => {
    await expect(runModuleJob({ jobType: 't_none', payload: {} })).rejects.toThrow(/no loaded module handles job type t_none/)
  })

  it('refuses a second handler for one job type, and stop removes the handler', async () => {
    const unprovide = provideModuleJobHandler('t_two', async () => {})
    expect(() => provideModuleJobHandler('t_two', async () => {})).toThrow(/already/)
    unprovide()
    await expect(runModuleJob({ jobType: 't_two', payload: {} })).rejects.toThrow(/no loaded module/)
  })
})
