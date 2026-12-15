import { describe, expect, it } from 'vitest'
import { pastedImageFiles } from './pasted-images'

const item = (kind: string, type: string, file: File | null) => ({ kind, type, getAsFile: () => file })
const clip = (...items: ReturnType<typeof item>[]) => ({ items: items as unknown as DataTransferItemList })
const at = () => new Date('2026-12-15T10:00:00.000Z')

describe('pastedImageFiles (wish 293258ad)', () => {
  it('turns pasted images into named files for the attachment path', () => {
    const png = new File([new Uint8Array([1, 2])], 'image.png', { type: 'image/png' })
    const files = pastedImageFiles(clip(item('file', 'image/png', png), item('file', 'image/jpeg', png)), at)
    expect(files.map((f) => [f.name, f.type, f.size])).toEqual([
      ['pasted-image-2026-12-15T10-00-00-000Z.png', 'image/png', 2],
      ['pasted-image-2026-12-15T10-00-00-000Z-2.jpeg', 'image/jpeg', 2],
    ])
  })

  it('leaves text and non-image files to the normal paste', () => {
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' })
    expect(pastedImageFiles(clip(item('string', 'text/plain', null), item('file', 'application/pdf', pdf)), at)).toEqual([])
    expect(pastedImageFiles(null)).toEqual([])
  })
})
