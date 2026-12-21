import { describe, expect, it, vi } from 'vitest'
import { KEPT_FRESH_MS, KeptRead } from './kept-read.svelte'

function setup<T = { tag: string }>(initial: T | null = null) {
  let now = 1_000
  const answers: Array<(res: Response) => void> = []
  const fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        answers.push(resolve)
      }),
  )
  const read = new KeptRead<T>('/api/thing', { fetch: fetch as never, now: () => now }, initial)
  const answer = async (i: number, body: unknown, status = 200) => {
    answers[i](new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
    await new Promise((r) => setTimeout(r, 0))
  }
  return { read, fetch, answer, tick: (ms: number) => (now += ms) }
}

describe('a kept read', () => {
  it('reads once, then shows what it kept without reading while it is current', async () => {
    const { read, fetch, answer, tick } = setup()
    const first = read.ensure()
    expect(read.loading).toBe(true)
    await answer(0, { tag: 'one' })
    await first
    expect(read.value).toEqual({ tag: 'one' })
    tick(KEPT_FRESH_MS - 1)
    await read.ensure()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('/api/thing', { headers: { accept: 'application/json' } })
  })

  it('an older answer stays shown while it is read again in the background', async () => {
    const { read, fetch, answer, tick } = setup({ tag: 'kept' })
    tick(KEPT_FRESH_MS)
    const again = read.ensure()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(read.value).toEqual({ tag: 'kept' })
    await answer(0, { tag: 'new' })
    await again
    expect(read.value).toEqual({ tag: 'new' })
    expect(read.loading).toBe(false)
  })

  it('reads running at the same time are one read', async () => {
    const { read, fetch, answer } = setup()
    const a = read.ensure()
    const b = read.ensure()
    expect(fetch).toHaveBeenCalledTimes(1)
    await answer(0, { tag: 'one' })
    await Promise.all([a, b])
    expect(read.value).toEqual({ tag: 'one' })
  })

  it("a failure keeps the server's own words, and the next ensure reads again", async () => {
    const { read, fetch, answer } = setup()
    const first = read.ensure()
    await answer(0, { error: 'Brain patterns could not be loaded right now.' }, 502)
    await first
    expect(read.error).toEqual({
      said: 'Brain patterns could not be loaded right now.',
      detail: 'GET /api/thing answered 502: Brain patterns could not be loaded right now.',
    })
    const retry = read.ensure()
    expect(read.error).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
    await answer(1, { tag: 'ok' })
    await retry
    expect(read.value).toEqual({ tag: 'ok' })
  })

  it('a non-JSON answer or a broken transport is a failure without words', async () => {
    const { read, answer } = setup()
    const first = read.refresh()
    await answer(0, 'Bad gateway', 502)
    await first
    expect(read.error).toEqual({ said: null, detail: 'GET /api/thing answered 502' })
  })

  it("a write's answer is kept, and a read that started before it never overwrites it", async () => {
    const { read, answer } = setup({ tag: 'card 1' })
    const background = read.refresh()
    read.keep({ tag: 'card 2' })
    await answer(0, { tag: 'card 1 again' })
    await background
    expect(read.value).toEqual({ tag: 'card 2' })
    expect(read.loading).toBe(false)
    read.fail({ said: 'Could not answer.', detail: 'POST answered 500' })
    expect(read.error?.said).toBe('Could not answer.')
  })
})
