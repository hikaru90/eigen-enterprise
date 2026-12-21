import { describe, expect, it } from 'vitest'
import { cursorRoomFor, type CursorRoomInput } from './cursor-room'

const base: CursorRoomInput = {
  shell: true,
  visible: true,
  inCallElsewhere: false,
  path: '/messages',
  others: [{ coworker: false, where: { path: '/messages' } }],
}

describe('cursorRoomFor', () => {
  it('opens the page’s room when a person is on the same page', () => {
    expect(cursorRoomFor(base)).toBe('/messages')
  })
  it('no room while I am in a call in another tab (the call tab needs the connection)', () => {
    expect(cursorRoomFor({ ...base, inCallElsewhere: true })).toBeNull()
  })
  it('no room without the shell or when the tab is hidden', () => {
    expect(cursorRoomFor({ ...base, shell: false })).toBeNull()
    expect(cursorRoomFor({ ...base, visible: false })).toBeNull()
  })
  it('no room for a co-worker alone or for people on other pages', () => {
    expect(cursorRoomFor({ ...base, others: [{ coworker: true, where: { path: '/messages' } }] })).toBeNull()
    expect(cursorRoomFor({ ...base, others: [{ coworker: false, where: { path: '/drive' } }] })).toBeNull()
  })
})
