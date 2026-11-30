import { describe, expect, it } from 'vitest'
import { detectSignatureMime } from './signature'

const PDF = new TextEncoder().encode('%PDF-1.7\n%âãÏÓ\n1 0 obj')
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46])
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50,
])
const GIF = new TextEncoder().encode('GIF89a......')
const RIFF_WAV = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45])

describe('detectSignatureMime (the format signature, never the file name)', () => {
  it('recognises PDF, PNG, JPEG and WebP', () => {
    expect(detectSignatureMime(PDF)).toBe('application/pdf')
    expect(detectSignatureMime(PNG)).toBe('image/png')
    expect(detectSignatureMime(JPEG)).toBe('image/jpeg')
    expect(detectSignatureMime(WEBP)).toBe('image/webp')
  })

  it('refuses everything else, including other RIFF containers and too-short files', () => {
    expect(detectSignatureMime(GIF)).toBeNull()
    expect(detectSignatureMime(RIFF_WAV)).toBeNull()
    expect(detectSignatureMime(new Uint8Array([0x25, 0x50]))).toBeNull()
    expect(detectSignatureMime(new Uint8Array())).toBeNull()
  })
})
