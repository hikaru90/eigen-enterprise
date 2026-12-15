import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { StreamingArchive } from '$lib/server/export/company/archive'
import { readZipEntry, readZipIndex, readZipJsonLines, readZipText, ZipReadError } from './zip-reader'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ee-import-zip-'))
  dirs.push(d)
  return d
}

async function archive(): Promise<string> {
  const file = join(tmp(), 'export.zip')
  const a = new StreamingArchive(file)
  await a.add('data/contact.jsonl', [new TextEncoder().encode('{"id":"c1"}\n{"id":"c2","name":"Ada"}\n')])
  await a.add('files/blobs/drive/abc', [new Uint8Array([1, 2, 3])], { store: true })
  await a.addText('manifest.json', '{"format":3}')
  await a.finish()
  return file
}

describe('the import’s zip reader', () => {
  it('reads what the export’s archive writer wrote: index, text, JSON Lines and stored bytes', async () => {
    const file = await archive()
    const index = await readZipIndex(file)
    expect([...index.keys()].sort()).toEqual(['data/contact.jsonl', 'files/blobs/drive/abc', 'manifest.json'])
    expect(JSON.parse(await readZipText(file, index.get('manifest.json')!))).toEqual({ format: 3 })
    const rows: Record<string, unknown>[] = []
    for await (const r of readZipJsonLines(file, index.get('data/contact.jsonl')!)) rows.push(r)
    expect(rows).toEqual([{ id: 'c1' }, { id: 'c2', name: 'Ada' }])
    const parts: Uint8Array[] = []
    for await (const c of readZipEntry(file, index.get('files/blobs/drive/abc')!)) parts.push(c)
    expect([...Buffer.concat(parts)]).toEqual([1, 2, 3])
  })

  it('refuses a file that is not a zip', async () => {
    const file = join(tmp(), 'not.zip')
    writeFileSync(file, 'hello')
    await expect(readZipIndex(file)).rejects.toBeInstanceOf(ZipReadError)
  })
})
