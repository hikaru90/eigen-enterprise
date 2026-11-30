import { describe, expect, it } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import type { CoworkerNotice } from '$lib/ports/coworkers'
import { coworkerNoticesFor } from './coworker-notices'

const notice = { coworker: { id: 'c1', name: 'Ada' }, at: '2026-11-30T10:00:00.000Z', href: '/settings/org/c1' } as CoworkerNotice

describe('Needs you rows from AI co-workers (port coworkers.notices)', () => {
  it('reads the person’s rows from the provider', async () => {
    const seen: string[] = []
    const rows = await coworkerNoticesFor('u1', async () => ({
      needsYou: async (userId) => {
        seen.push(userId)
        return [notice]
      },
    }))
    expect(rows).toEqual([notice])
    expect(seen).toEqual(['u1'])
  })

  it('with Co-workers not loaded, there are no rows (like a switched-off module’s embed)', async () => {
    await expect(coworkerNoticesFor('u1', () => Promise.reject(new KernelError('port_unavailable', 'not loaded')))).resolves.toEqual([])
  })

  it('any other failure is a failure', async () => {
    await expect(coworkerNoticesFor('u1', () => Promise.reject(new Error('db down')))).rejects.toThrow('db down')
  })
})
