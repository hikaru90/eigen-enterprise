import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { pluginOnMock } = vi.hoisted(() => ({ pluginOnMock: vi.fn(async (_id: string) => true) }))
vi.mock('$lib/server/plugins/background', () => ({ pluginOn: pluginOnMock }))

import { provideModuleTick } from './module-ticks'
import { runningModuleTicks, startOtherModuleTicks } from './other-module-ticks'

const settle = () => Promise.all(runningModuleTicks())
let undo: Array<() => void> = []
const provide = (id: string, tick: () => Promise<unknown>) => undo.push(provideModuleTick(id, tick))

beforeEach(() => {
  pluginOnMock.mockImplementation(async () => true)
})
afterEach(async () => {
  await settle()
  for (const u of undo) u()
  undo = []
  vi.restoreAllMocks()
})

describe('startOtherModuleTicks', () => {
  it('runs the tick of any module that provides one, without anybody naming it', async () => {
    const support = vi.fn(async () => {})
    const future = vi.fn(async () => {})
    provide('support', support)
    provide('a-module-of-next-year', future)
    await startOtherModuleTicks()
    await settle()
    expect(support).toHaveBeenCalledOnce()
    expect(future).toHaveBeenCalledOnce()
  })

  it('leaves the modules the global tick runs itself alone, and one that is switched off', async () => {
    pluginOnMock.mockImplementation(async (id: string) => id !== 'support')
    const ran: string[] = []
    for (const id of ['calendar', 'drive', 'contribute', 'coworkers', 'messages', 'support', 'crm']) provide(id, async () => ran.push(id))
    await startOtherModuleTicks()
    await settle()
    expect(ran).toEqual(['crm'])
  })

  it('never waits for a slow tick and never starts a second one beside it', async () => {
    let finish: () => void = () => {}
    const slow = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    provide('support', slow)
    await startOtherModuleTicks()
    await startOtherModuleTicks()
    expect(slow).toHaveBeenCalledOnce()
    finish()
    await settle()
    await startOtherModuleTicks()
    expect(slow).toHaveBeenCalledTimes(2)
    finish()
  })

  it('logs a failing tick with its module; the others run and the next minute tries again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = vi.fn(async () => {
      throw new Error('website: no public domain')
    })
    const crm = vi.fn(async () => {})
    provide('support', failing)
    provide('crm', crm)
    await startOtherModuleTicks()
    await settle()
    expect(error).toHaveBeenCalledWith('[support] background tick failed', { message: 'website: no public domain' })
    expect(crm).toHaveBeenCalledOnce()
    await startOtherModuleTicks()
    await settle()
    expect(failing).toHaveBeenCalledTimes(2)
  })
})
