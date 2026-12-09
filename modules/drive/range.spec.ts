import { describe, expect, it } from 'vitest'
import { parseRange, sliceStream } from './range'

describe('parseRange', () => {
  it.each([
    [null, 100, { kind: 'none' }],
    ['bytes=0-9', 100, { kind: 'range', start: 0, end: 9 }],
    ['bytes=10-', 100, { kind: 'range', start: 10, end: 99 }],
    ['bytes=-20', 100, { kind: 'range', start: 80, end: 99 }],
    ['bytes=-500', 100, { kind: 'range', start: 0, end: 99 }],
    ['bytes=90-500', 100, { kind: 'range', start: 90, end: 99 }],
    ['bytes=100-', 100, { kind: 'unsatisfiable' }],
    ['bytes=-0', 100, { kind: 'unsatisfiable' }],
    ['bytes=0-', 0, { kind: 'unsatisfiable' }],
    ['bytes=9-3', 100, { kind: 'none' }],
    ['bytes=0-1,5-9', 100, { kind: 'none' }],
    ['items=0-9', 100, { kind: 'none' }],
    ['bytes=-', 100, { kind: 'none' }],
  ] as const)('%s of %d → %j', (header, size, want) => {
    expect(parseRange(header, size)).toEqual(want)
  })
})

describe('sliceStream', () => {
  async function collect(chunks: Uint8Array[], start: number, end: number): Promise<number[]> {
    async function* src() {
      yield* chunks
    }
    const out: number[] = []
    for await (const c of sliceStream(src(), start, end)) out.push(...c)
    return out
  }
  const chunks = [new Uint8Array([0, 1, 2, 3]), new Uint8Array([4, 5, 6]), new Uint8Array([7, 8, 9])]

  it('cuts across chunk borders', async () => {
    expect(await collect(chunks, 2, 7)).toEqual([2, 3, 4, 5, 6, 7])
  })
  it('a range inside one chunk', async () => {
    expect(await collect(chunks, 5, 5)).toEqual([5])
  })
  it('stops reading after the end', async () => {
    let pulled = 0
    async function* src() {
      for (const c of chunks) {
        pulled++
        yield c
      }
    }
    for await (const _ of sliceStream(src(), 0, 1)) void _
    expect(pulled).toBe(1)
  })
})
