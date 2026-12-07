import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTOSAVE_MS, DraftSaver, type DraftSaveResult } from './draft-saver'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function setup() {
  const pending: Array<(r: DraftSaveResult<number>) => void> = []
  const save = vi.fn(() => new Promise<DraftSaveResult<number>>((done) => void pending.push(done)))
  const saved: number[] = []
  const statuses: string[] = []
  const saver = new DraftSaver<number>({ save, onsaved: (d) => void saved.push(d), onstatus: (s) => void statuses.push(s) })
  const answer = async (r: DraftSaveResult<number>) => {
    pending.shift()!(r)
    await vi.advanceTimersByTimeAsync(0)
  }
  return { saver, save, saved, statuses, answer }
}

describe('DraftSaver', () => {
  it('saves once after a pause in typing, never before anything was typed', async () => {
    const { saver, save } = setup()
    await saver.flush()
    expect(save).not.toHaveBeenCalled()
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1)
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('never runs two saves at once; what was typed meanwhile is saved after', async () => {
    const { saver, save, saved, statuses, answer } = setup()
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    expect(save).toHaveBeenCalledTimes(1)
    await answer({ kind: 'saved', draft: 1 })
    expect(save).toHaveBeenCalledTimes(2)
    await answer({ kind: 'saved', draft: 2 })
    expect(saved).toEqual([1, 2])
    expect(statuses.at(-1)).toBe('saved')
  })

  it('a conflict stops saving until the person keeps their copy as its own draft', async () => {
    const { saver, save, statuses, answer } = setup()
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    await answer({ kind: 'conflict' })
    expect(statuses.at(-1)).toBe('conflict')
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 5)
    expect(save).toHaveBeenCalledTimes(1)
    void saver.unblock()
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('a failed save does not loop; the next edit tries again', async () => {
    const { saver, save, statuses, answer } = setup()
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    await answer({ kind: 'failed', error: 'offline', agent: null })
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 5)
    expect(save).toHaveBeenCalledTimes(1)
    expect(statuses.at(-1)).toBe('failed')
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('holds while a send runs, goes on when it was refused, and stops for good once sent', async () => {
    const { saver, save, answer } = setup()
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    let held = false
    void saver.hold().then(() => (held = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(held).toBe(false)
    await answer({ kind: 'saved', draft: 1 })
    expect(held).toBe(true)
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    expect(save).toHaveBeenCalledTimes(1)
    saver.resume()
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    expect(save).toHaveBeenCalledTimes(2)
    await answer({ kind: 'saved', draft: 2 })
    saver.stop()
    saver.edited()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS)
    expect(save).toHaveBeenCalledTimes(2)
  })
})
