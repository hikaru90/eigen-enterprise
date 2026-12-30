import { describe, expect, it, vi } from 'vitest'
import { InputSender, keyInput, pagePoint, type BrowserInput } from './input'

const key = (over: Partial<Parameters<typeof keyInput>[0]>) => ({ key: 'a', code: 'KeyA', keyCode: 65, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...over })

describe('keyInput', () => {
  it('a character writes itself, also one made with AltGr or Option', () => {
    expect(keyInput(key({}), 'down')).toMatchObject({ key: 'a', text: 'a', modifiers: 0 })
    expect(keyInput(key({ key: '@', ctrlKey: true, altKey: true }), 'down')).toMatchObject({ text: '@', modifiers: 0 })
    expect(keyInput(key({}), 'up')).not.toHaveProperty('text')
  })
  it('Enter submits; select-all works from a Mac', () => {
    expect(keyInput(key({ key: 'Enter', code: 'Enter', keyCode: 13 }), 'down')).toMatchObject({ text: '\r' })
    expect(keyInput(key({ metaKey: true }), 'down')).toMatchObject({ key: 'a', modifiers: 2 })
  })
  it('leaves shortcuts, paste and composed letters to the person’s own browser', () => {
    for (const e of [key({ key: 'v', metaKey: true }), key({ key: 'r', ctrlKey: true }), key({ key: 'Dead' }), key({ isComposing: true }), key({ key: 'Unidentified', keyCode: 229 })]) expect(keyInput(e, 'down')).toBeNull()
  })
})

it('a point on the picture is the page’s own pixel, never outside it', () => {
  const box = { left: 10, top: 20, width: 640, height: 400 }
  expect(pagePoint({ clientX: 330, clientY: 220 }, box)).toEqual({ x: 640, y: 400 })
  expect(pagePoint({ clientX: 0, clientY: 9999 }, box)).toEqual({ x: 0, y: 799 })
})

describe('InputSender', () => {
  const move = (x: number): BrowserInput => ({ type: 'mouse', action: 'move', x, y: 0, button: 'none', clicks: 0, modifiers: 0 })
  const text = (t: string): BrowserInput => ({ type: 'text', text: t })

  it('sends in order, one request at a time, moves as the last one', async () => {
    const sent: BrowserInput[][] = []
    let free = () => {}
    const sender = new InputSender((events) => {
      sent.push(events)
      return new Promise((resolve) => (free = () => resolve(true)))
    }, vi.fn())
    sender.push(text('a'))
    for (const e of [move(1), move(2), text('b')]) sender.push(e)
    expect(sent).toEqual([[text('a')]])
    free()
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual([move(2), text('b')])
  })

  it('a failure drops what was to follow and says only that it failed', async () => {
    const failed = vi.fn()
    const post = vi.fn(async () => false)
    const sender = new InputSender(post, failed)
    sender.push(text('hunter2'))
    sender.push(text('more'))
    await vi.waitFor(() => expect(failed).toHaveBeenCalledExactlyOnceWith())
    expect(post).toHaveBeenCalledTimes(1)
  })
})
