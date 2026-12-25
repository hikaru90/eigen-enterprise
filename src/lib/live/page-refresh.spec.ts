import { beforeEach, describe, expect, it } from 'vitest'
import { PageRefresh } from './page-refresh'
import { ALL_TOPICS, BELL_TOPIC } from './wire'

let busy: boolean
let topic: string | null
let read: string[]
let hold: Promise<void>
let r: PageRefresh
beforeEach(() => {
  busy = false
  topic = 'module:support'
  read = []
  hold = Promise.resolve()
  r = new PageRefresh({ topic: () => topic, busy: () => busy, refresh: async (t) => (read.push(t), hold) })
})

describe('PageRefresh', () => {
  it('reads the page again for its own topic and for “everything”, never for another', async () => {
    await r.changed(new Set([BELL_TOPIC, 'module:crm']))
    expect(read).toEqual([])
    await r.changed(new Set(['module:support']))
    await r.changed(new Set([ALL_TOPICS]))
    expect(read).toEqual(['module:support', 'module:support'])
    topic = null
    await r.changed(new Set([ALL_TOPICS]))
    expect(read).toHaveLength(2)
  })

  it('waits while the person navigates or has a dialog open, then reads once', async () => {
    busy = true
    await r.changed(new Set(['module:support']))
    await r.changed(new Set(['module:support']))
    expect(read).toEqual([])
    busy = false
    await r.settled()
    await r.settled()
    expect(read).toEqual(['module:support'])
  })

  it('a change during a refresh is read right after it', async () => {
    let done = () => {}
    hold = new Promise((ok) => (done = ok))
    const first = r.changed(new Set(['module:support']))
    await r.changed(new Set(['module:support']))
    expect(read).toHaveLength(1)
    hold = Promise.resolve()
    done()
    await first
    expect(read).toHaveLength(2)
  })

  it('a refresh that fails does not end the next ones', async () => {
    hold = Promise.reject(new Error('offline'))
    await expect(r.changed(new Set(['module:support']))).rejects.toThrow('offline')
    hold = Promise.resolve()
    await r.changed(new Set(['module:support']))
    expect(read).toHaveLength(2)
  })
})
