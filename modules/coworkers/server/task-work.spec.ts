import { describe, expect, it } from 'vitest'
import { outsideRequestDb } from './task-work'
import { bindCoworkerTestHost } from './test-host'

/** Leaving the request's DB scope is the host's (src/lib/module-host/coworkers-outside-request.spec.ts checks it). */
describe('outsideRequestDb', () => {
  it('runs the work through the host’s tasks.outsideRequest', async () => {
    const calls: string[] = []
    bindCoworkerTestHost({
      tasks: {
        outsideRequest: <T,>(fn: () => T): T => {
          calls.push('outside')
          return fn()
        },
      },
    })
    expect(await outsideRequestDb(async () => 'done')).toBe('done')
    expect(calls).toEqual(['outside'])
  })
})
