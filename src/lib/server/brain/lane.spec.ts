import { describe, expect, it } from 'vitest'
import { getCurrentTraceGroupId, runWithTrace } from '$lib/server/activity/trace-context'
import { runningBrainPass, startBrainPass } from './lane'

describe('startBrainPass', () => {
  it('runs the pass outside whatever trace started it (each item brings its own cause)', async () => {
    let seen: string | undefined = 'unset'
    await runWithTrace('6c5b4a39-2817-4f6e-9d5c-4b3a29180f7e', async () => {
      expect(startBrainPass(async () => {
        seen = getCurrentTraceGroupId()
      })).toBe('started')
    })
    await runningBrainPass()
    expect(seen).toBeUndefined()
  })
})
