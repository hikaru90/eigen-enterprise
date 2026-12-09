import { Zip, ZipPassThrough } from 'fflate'

/**
 * "Download all" for a message's files (wish 6d0f6655): a zip written one
 * file at a time (stored entries — photos, PDFs and videos are compressed
 * already), so only one file sits in memory at once.
 */

/** Names made unique within the archive: "a.pdf", "a (2).pdf", "a (3).pdf"; "/" and "\" become "_". */
export function uniqueNames(names: readonly string[]): string[] {
  const taken = new Set<string>()
  return names.map((raw) => {
    const name = raw.replace(/[/\\]/g, '_').trim() || 'file'
    let candidate = name
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const ext = dot > 0 ? name.slice(dot) : ''
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`
    taken.add(candidate.toLowerCase())
    return candidate
  })
}

export type ZipSource = { name: string; read: () => Promise<Uint8Array> }

/** The files as a zip stream, each read only when the previous one is written. */
export function zipStream(files: readonly ZipSource[]): ReadableStream<Uint8Array> {
  let index = 0
  let zip: Zip | null = null
  return new ReadableStream<Uint8Array>({
    start(controller) {
      zip = new Zip((err, chunk, final) => {
        if (err) return controller.error(err)
        controller.enqueue(chunk)
        if (final) controller.close()
      })
    },
    async pull() {
      const z = zip!
      if (index >= files.length) {
        if (index === files.length) {
          index++
          z.end()
        }
        return
      }
      const f = files[index++]!
      const bytes = await f.read()
      const entry = new ZipPassThrough(f.name)
      z.add(entry)
      entry.push(bytes, true)
    },
  })
}

/** "Bea's files.zip"-safe archive name from a message: "files-<first 8 of its id>.zip". */
export const zipFileName = (messageId: string) => `files-${messageId.slice(0, 8)}.zip`
