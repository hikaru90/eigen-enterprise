import { gzipSync } from 'node:zlib'

/** TEST ONLY — writes a .tar.gz with any entry type and any path, hostile ones included. */
export type TarItem = { path: string; content?: Uint8Array; type?: string; mode?: number; link?: string }

export function tarGz(items: readonly TarItem[]): Buffer {
  const chunks: Buffer[] = []
  for (const { path, content = new Uint8Array(0), type = '0', mode = 0o644, link = '' } of items) {
    const h = Buffer.alloc(512)
    h.write(path, 0, 100)
    h.write(`${mode.toString(8).padStart(7, '0')}\0`, 100)
    // Owned by a person, as real archives are.
    h.write('0000765\0', 108)
    h.write('0000024\0', 116)
    h.write(`${content.byteLength.toString(8).padStart(11, '0')}\0`, 124)
    h.write('00000000000\0', 136)
    h.write('        ', 148)
    h.write(type, 156)
    h.write(link, 157, 100)
    h.write('ustar\0', 257)
    h.write('00', 263)
    h.write(`${h.reduce((s, b) => s + b, 0).toString(8).padStart(6, '0')}\0 `, 148)
    chunks.push(h, Buffer.from(content), Buffer.alloc((512 - (content.byteLength % 512)) % 512))
  }
  chunks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(chunks))
}
