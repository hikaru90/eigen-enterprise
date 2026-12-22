import { describe, expect, it } from 'vitest'
import {
  KEEP_AT_LEAST,
  MEMORY_GIST_CHARS,
  memoryWorthKeeping,
  startProactiveCapture,
  type ProactiveCaptureDeps,
  type WorthKeepingClef,
} from './proactive-capture'

function setup(clef: WorthKeepingClef | Error, captureFails?: Error) {
  const decided: Array<{ userId: string; text: string }> = []
  const captured: Array<{ userId: string; text: string }> = []
  const deps: ProactiveCaptureDeps = {
    async decide(input) {
      decided.push(input)
      if (clef instanceof Error) throw clef
      return clef
    },
    async capture(userId, text) {
      if (captureFails) throw captureFails
      captured.push({ userId, text })
      return { thoughtId: 't-1' }
    },
  }
  return { deps, decided, captured }
}

const keep = (confidence = 0.9): WorthKeepingClef => ({ decisionId: 'd-1', choice: 'keep', confidence })

describe('memory.worth_keeping (wish 128d641d)', () => {
  it('is a keep/skip closed set, enforced, never asking, logging only the length of the private message', () => {
    expect(memoryWorthKeeping.choices).toEqual(['keep', 'skip'])
    expect(memoryWorthKeeping.status).toBe('enforced')
    expect(memoryWorthKeeping.lowConfidence).toBe(0)
    expect(memoryWorthKeeping.logInput({ userId: 'u', text: 'Acme renews in March' })).toEqual({ textChars: 20 })
    expect(memoryWorthKeeping.state({ userId: 'u', text: 'Acme renews in March' })).toContain('Acme renews in March')
  })
})

describe('startProactiveCapture', () => {
  it('asks Clef as soon as the turn starts, before it is settled', () => {
    const s = setup(keep())
    startProactiveCapture(s.deps, { userId: 'ony', text: '  Acme renews in March  ' })
    expect(s.decided).toEqual([{ userId: 'ony', text: 'Acme renews in March' }])
  })

  it('stores the person’s own words in their Memory when Clef says keep', async () => {
    const s = setup(keep())
    const saved = await startProactiveCapture(s.deps, { userId: 'ony', text: 'We decided: Acme renews in March.' }).settle(false)
    expect(s.captured).toEqual([{ userId: 'ony', text: 'We decided: Acme renews in March.' }])
    expect(saved).toEqual({ thoughtId: 't-1', gist: 'We decided: Acme renews in March.' })
  })

  it('does not store twice when the brain already called memory.capture_thought in the turn', async () => {
    const s = setup(keep())
    expect(await startProactiveCapture(s.deps, { userId: 'ony', text: 'remember Acme renews in March' }).settle(true)).toBeNull()
    expect(s.captured).toEqual([])
  })

  it('stores nothing on skip, or when Clef is unsure of keep', async () => {
    const skip = setup({ decisionId: 'd', choice: 'skip', confidence: 0.95 })
    expect(await startProactiveCapture(skip.deps, { userId: 'ony', text: 'what is on today?' }).settle(false)).toBeNull()
    const unsure = setup(keep(KEEP_AT_LEAST - 0.01))
    expect(await startProactiveCapture(unsure.deps, { userId: 'ony', text: 'maybe Acme' }).settle(false)).toBeNull()
    expect([...skip.captured, ...unsure.captured]).toEqual([])
  })

  it('fails loud from settle when Clef or the capture fails (the chat logs it)', async () => {
    const clefDown = setup(new Error('clef down'))
    const pending = startProactiveCapture(clefDown.deps, { userId: 'ony', text: 'Acme renews in March' })
    await expect(pending.settle(false)).rejects.toThrow('clef down')
    const storeDown = setup(keep(), new Error('db down'))
    await expect(startProactiveCapture(storeDown.deps, { userId: 'ony', text: 'Acme renews' }).settle(false)).rejects.toThrow('db down')
  })

  it('clips the toast’s gist and refuses an empty message', () => {
    const s = setup(keep())
    expect(() => startProactiveCapture(s.deps, { userId: 'ony', text: '   ' })).toThrow()
    return startProactiveCapture(s.deps, { userId: 'ony', text: 'x'.repeat(500) })
      .settle(false)
      .then((saved) => expect(saved?.gist.length).toBe(MEMORY_GIST_CHARS))
  })
})
