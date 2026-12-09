import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { uniqueNames, zipStream } from './zip'

describe('uniqueNames', () => {
  it('numbers repeated names before the extension, case-insensitively', () => {
    expect(uniqueNames(['a.pdf', 'A.pdf', 'a.pdf', 'b', 'b'])).toEqual(['a.pdf', 'A (2).pdf', 'a (3).pdf', 'b', 'b (2)'])
  })
  it('keeps names flat: no folders inside the archive', () => {
    expect(uniqueNames(['x/y.txt', '..\\z.txt', ''])).toEqual(['x_y.txt', '.._z.txt', 'file'])
  })
})

describe('zipStream', () => {
  it('writes every file, readable by an unzipper', async () => {
    const enc = new TextEncoder()
    const stream = zipStream([
      { name: 'one.txt', read: async () => enc.encode('one') },
      { name: 'two.txt', read: async () => enc.encode('two two') },
    ])
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    const out = unzipSync(bytes)
    expect(Object.keys(out).sort()).toEqual(['one.txt', 'two.txt'])
    expect(new TextDecoder().decode(out['two.txt'])).toBe('two two')
  })
})
