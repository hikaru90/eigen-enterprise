import { describe, expect, it } from 'vitest'
import { splitToolImage, withoutImageBytes } from './tool-image'

const drawn = { check: { ok: true }, image: { mime: 'image/jpeg', dataB64: 'AAAA' } }

describe('a tool result with a picture', () => {
  it('gives the picture and the rest apart', () => {
    expect(splitToolImage(drawn)).toEqual({ result: { check: { ok: true } }, image: { mime: 'image/jpeg', dataB64: 'AAAA' } })
  })

  it('names the picture for a reader of text, without its bytes', () => {
    const text = JSON.stringify(withoutImageBytes(drawn))
    expect(text).not.toContain('AAAA')
    expect(JSON.parse(text)).toEqual({ check: { ok: true }, image: { mime: 'image/jpeg', bytes: 3, note: 'The picture itself is not shown here.' } })
  })

  it('leaves every other result as it is', () => {
    for (const result of [null, 'text', [drawn], { image: 'https://example.com/a.png' }, { image: { mime: 'image/svg+xml', dataB64: 'AAAA' } }]) {
      expect(splitToolImage(result)).toEqual({ result, image: null })
      expect(withoutImageBytes(result)).toBe(result)
    }
  })
})
