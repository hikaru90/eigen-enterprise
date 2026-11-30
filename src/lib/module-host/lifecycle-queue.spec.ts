import { describe, expect, it } from 'vitest'
import { inModuleLifecycle } from './lifecycle-queue'

/** A promise and its resolve, to hold an operation open. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void
  const wait = new Promise<void>((r) => (open = r))
  return { wait, open }
}

describe('inModuleLifecycle (one module lifecycle operation at a time)', () => {
  it('runs operations in call order, the next one only after the one before settled', async () => {
    const log: string[] = []
    const slow = gate()
    const a = inModuleLifecycle('a', async () => {
      log.push('a begin')
      await slow.wait
      log.push('a end')
      return 'A'
    })
    const b = inModuleLifecycle('b', async () => {
      log.push('b begin')
      log.push('b end')
      return 'B'
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(log).toEqual(['a begin'])
    slow.open()
    expect(await Promise.all([a, b])).toEqual(['A', 'B'])
    expect(log).toEqual(['a begin', 'a end', 'b begin', 'b end'])
  })

  it('an operation that throws rejects to its own caller and does not wedge the queue', async () => {
    const log: string[] = []
    const slow = gate()
    const a = inModuleLifecycle('a', async () => {
      log.push('a begin')
      await slow.wait
      throw new Error('a failed on purpose')
    })
    const b = inModuleLifecycle('b', async () => {
      log.push('b begin')
      return 'B'
    })
    slow.open()
    await expect(a).rejects.toThrow('a failed on purpose')
    expect(await b).toBe('B')
    expect(log).toEqual(['a begin', 'b begin'])
    // A synchronous throw is the same.
    await expect(
      inModuleLifecycle('c', () => {
        throw new Error('c threw')
      }),
    ).rejects.toThrow('c threw')
    expect(await inModuleLifecycle('d', async () => 'D')).toBe('D')
  })

  it('a step of the running operation (host.install → loader.loadVersion) runs inside it, not queued behind it', async () => {
    const log: string[] = []
    const outer = inModuleLifecycle('install', async () => {
      log.push('install begin')
      await inModuleLifecycle('load', async () => {
        log.push('load')
      })
      log.push('install end')
    })
    const next = inModuleLifecycle('rollback', async () => {
      log.push('rollback')
    })
    await Promise.all([outer, next])
    expect(log).toEqual(['install begin', 'load', 'install end', 'rollback'])
  })

  it('work an operation left running after it settled queues like any other caller', async () => {
    const log: string[] = []
    const later = gate()
    let escaped!: Promise<void>
    await inModuleLifecycle('a', async () => {
      escaped = (async () => {
        await later.wait
        await inModuleLifecycle('escaped', async () => {
          log.push('escaped begin')
          await new Promise((r) => setTimeout(r, 5))
          log.push('escaped end')
        })
      })()
    })
    const held = gate()
    const b = inModuleLifecycle('b', async () => {
      log.push('b begin')
      later.open()
      await held.wait
      log.push('b end')
    })
    await new Promise((r) => setTimeout(r, 10))
    held.open()
    await Promise.all([b, escaped])
    expect(log).toEqual(['b begin', 'b end', 'escaped begin', 'escaped end'])
  })
})
