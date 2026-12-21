import { describe, expect, it } from 'vitest'
import { CURSOR_FRESH_MS, CursorRooms, parsePoint, parseRoom, type CursorFrame } from './cursors'

function setup() {
  let t = 1_000
  const rooms = new CursorRooms(() => t)
  const tick = (ms: number) => (t += ms)
  const inbox = () => {
    const got: CursorFrame[][] = []
    return { got, send: (f: CursorFrame[]) => got.push(f) }
  }
  return { rooms, tick, inbox }
}

describe('CursorRooms', () => {
  it('sends a move to the others in the room, never back to the mover or to another room', () => {
    const { rooms, tick, inbox } = setup()
    const a = inbox()
    const b = inbox()
    const elsewhere = inbox()
    rooms.subscribe('/drive', 'a', a.send)
    rooms.subscribe('/drive', 'b', b.send)
    rooms.subscribe('/messages', 'c', elsewhere.send)
    tick(100)
    rooms.move('/drive', 'a', 'Ada', { x: 0.5, y: 120 })
    expect(b.got.at(-1)).toEqual([{ userId: 'a', name: 'Ada', point: { x: 0.5, y: 120 } }])
    expect(a.got).toEqual([[]])
    expect(elsewhere.got).toEqual([[]])
  })

  it('gives a newcomer the fresh cursors, not stale ones', () => {
    const { rooms, tick, inbox } = setup()
    rooms.subscribe('/drive', 'a', () => {})
    rooms.subscribe('/drive', 'b', () => {})
    rooms.move('/drive', 'a', 'Ada', { x: 0.1, y: 1 })
    tick(CURSOR_FRESH_MS + 1)
    rooms.move('/drive', 'b', 'Bo', { x: 0.2, y: 2 })
    const c = inbox()
    rooms.subscribe('/drive', 'c', c.send)
    expect(c.got).toEqual([[{ userId: 'b', name: 'Bo', point: { x: 0.2, y: 2 } }]])
  })

  it('drops a move that comes too soon after the last one', () => {
    const { rooms, tick } = setup()
    rooms.subscribe('/x', 'a', () => {})
    expect(rooms.move('/x', 'a', 'Ada', { x: 0, y: 0 })).toBe(true)
    tick(10)
    expect(rooms.move('/x', 'a', 'Ada', { x: 0.1, y: 0 })).toBe(false)
    tick(40)
    expect(rooms.move('/x', 'a', 'Ada', { x: 0.2, y: 0 })).toBe(true)
  })

  it('hides a cursor when the person’s last tab in the room closes', () => {
    const { rooms, inbox } = setup()
    const b = inbox()
    const leaveA1 = rooms.subscribe('/x', 'a', () => {})
    const leaveA2 = rooms.subscribe('/x', 'a', () => {})
    rooms.subscribe('/x', 'b', b.send)
    rooms.move('/x', 'a', 'Ada', { x: 0.3, y: 3 })
    leaveA1()
    expect(b.got.at(-1)?.[0].point).not.toBeNull()
    leaveA2()
    expect(b.got.at(-1)).toEqual([{ userId: 'a', name: 'Ada', point: null }])
    expect(rooms.inRoom('/x', 'a')).toBe(false)
  })
})

describe('parseRoom / parsePoint', () => {
  it('takes app paths only', () => {
    expect(parseRoom('/drive/folder/1')).toBe('/drive/folder/1')
    for (const bad of ['', 'drive', '//evil', '/a b', '/a?b', 3, '/' + 'x'.repeat(600)]) expect(parseRoom(bad)).toBeNull()
  })
  it('takes a point in range or null', () => {
    expect(parsePoint({ x: 0.5, y: 10 })).toEqual({ x: 0.5, y: 10 })
    expect(parsePoint(null)).toBeNull()
    for (const bad of [{ x: 2, y: 0 }, { x: 0, y: -1 }, { x: 'a', y: 0 }, 'x', undefined]) expect(parsePoint(bad)).toBeUndefined()
  })
})
