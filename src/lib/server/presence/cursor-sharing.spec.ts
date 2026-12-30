import { describe, expect, it, vi } from 'vitest'
import { CURSOR_SHARING_TTL_MS, CursorSharing } from './cursor-sharing'
import { CursorRooms, type CursorFrame } from './cursors'

function setup() {
  let now = 0
  const stored = new Map<string, boolean>()
  const store = {
    get: vi.fn(async (id: string) => stored.get(id) ?? true),
    set: vi.fn(async (id: string, on: boolean) => void stored.set(id, on)),
  }
  const rooms = new CursorRooms(() => now)
  const sharing = new CursorSharing(store, (id) => rooms.hide(id), () => now)
  return { stored, store, rooms, sharing, pass: (ms: number) => (now += ms) }
}

describe('CursorSharing', () => {
  it('disabling takes my pointer off the others’ page at once; someone joining later does not get it either', async () => {
    const { rooms, sharing } = setup()
    const seen: CursorFrame[][] = []
    rooms.subscribe('/drive', 'ann', () => {})
    rooms.subscribe('/drive', 'ben', (f) => seen.push(f))
    rooms.move('/drive', 'ann', 'Ann', { x: 0.5, y: 10 })
    await sharing.set('ann', false)
    expect(seen.at(-1)).toEqual([{ userId: 'ann', name: 'Ann', point: null }])
    expect(await sharing.get('ann')).toBe(false)
    const joined: CursorFrame[][] = []
    rooms.subscribe('/drive', 'cem', (f) => joined.push(f))
    expect(joined).toEqual([[]])
  })

  it('keeps an answer for a moment, then reads the store again', async () => {
    const { stored, store, sharing, pass } = setup()
    expect(await sharing.get('ann')).toBe(true)
    stored.set('ann', false) // switched in another process
    expect(await sharing.get('ann')).toBe(true)
    expect(store.get).toHaveBeenCalledTimes(1)
    pass(CURSOR_SHARING_TTL_MS)
    expect(await sharing.get('ann')).toBe(false)
  })

  it('a read that began before the switch never brings the old answer back', async () => {
    const { store, sharing } = setup()
    let answer = (_: boolean) => {}
    store.get.mockImplementationOnce(() => new Promise<boolean>((r) => (answer = r)))
    const reading = sharing.get('ann')
    await sharing.set('ann', false)
    answer(true)
    expect(await reading).toBe(false)
  })
})
