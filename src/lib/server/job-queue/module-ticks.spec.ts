import { describe, expect, it, vi } from 'vitest'
import { moduleTick, provideModuleTick } from './module-ticks'

describe('module ticks (an official module’s background work)', () => {
  it('a provided tick runs until the module takes it back', async () => {
    const tick = vi.fn(async () => 'ran')
    const undo = provideModuleTick('mt-a', tick)
    expect(await moduleTick('mt-a')!()).toBe('ran')
    undo()
    expect(moduleTick('mt-a')).toBeNull()
  })
  it('a second provider for the same module is refused loudly', () => {
    const undo = provideModuleTick('mt-b', async () => {})
    expect(() => provideModuleTick('mt-b', async () => {})).toThrow(/already provides a tick/)
    undo()
  })
})
