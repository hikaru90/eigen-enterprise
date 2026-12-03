import { describe, expect, it } from 'vitest'
import { collectDropped, entriesFromPicked, planUpload, type DropSource } from './upload'

const file = (name: string, relative = '', size = 1) => {
  const f = new File([new Uint8Array(size)], name)
  if (relative) Object.defineProperty(f, 'webkitRelativePath', { value: relative })
  return f
}

/** A directory entry as the browser's drop hands it out (readEntries in batches, then an empty one). */
function dir(name: string, kids: FileSystemEntry[], batch = 2): FileSystemDirectoryEntry {
  return {
    isDirectory: true,
    isFile: false,
    name,
    createReader: () => {
      let at = 0
      return {
        readEntries: (ok: (e: FileSystemEntry[]) => void) => {
          const out = kids.slice(at, at + batch)
          at += batch
          queueMicrotask(() => ok(out))
        },
      }
    },
  } as unknown as FileSystemDirectoryEntry
}
function fileEntry(name: string, fail?: string): FileSystemFileEntry {
  return {
    isDirectory: false,
    isFile: true,
    name,
    file: (ok: (f: File) => void, err: (e: Error) => void) =>
      queueMicrotask(() => (fail ? err(new Error(fail)) : ok(file(name)))),
  } as unknown as FileSystemFileEntry
}

describe('entriesFromPicked', () => {
  it('reads each file’s folders from the folder picker’s relative path; plain picks land right there', () => {
    expect(
      entriesFromPicked([file('a.jpg', 'Trip/day 1/a.jpg'), file('b.txt', 'Trip/b.txt')]).map(
        (e) => e.dirs,
      ),
    ).toEqual([['Trip', 'day 1'], ['Trip']])
    expect(entriesFromPicked([file('c.txt')])[0]!.dirs).toEqual([])
  })
})

describe('planUpload', () => {
  it('lists every folder once, parents before children', () => {
    const plan = planUpload(
      entriesFromPicked([file('a', 'T/x/y/a'), file('b', 'T/b'), file('c', 'T/x/c')]),
      [['T', 'empty']],
    )
    expect(plan.folders.map((d) => d.join('/'))).toEqual(['T', 'T/empty', 'T/x', 'T/x/y'])
  })
})

describe('collectDropped', () => {
  it('walks dropped folders in full (every batch), keeps empty folders, and names what it could not read', async () => {
    const sources: DropSource[] = [
      {
        kind: 'dir',
        entry: dir('Trip', [
          fileEntry('1.jpg'),
          fileEntry('2.jpg'),
          dir('day 2', [fileEntry('3.jpg')]),
          dir('empty', []),
          fileEntry('bad.raw', 'NotReadableError'),
        ]),
      },
      { kind: 'file', file: file('loose.txt') },
      { kind: 'unreadable', name: 'mystery' },
    ]
    const plan = await collectDropped(sources)
    expect(plan.files.map((e) => [...e.dirs, e.file.name].join('/')).sort()).toEqual([
      'Trip/1.jpg',
      'Trip/2.jpg',
      'Trip/day 2/3.jpg',
      'loose.txt',
    ])
    expect(plan.folders.map((d) => d.join('/'))).toEqual(['Trip', 'Trip/day 2', 'Trip/empty'])
    expect(plan.failures).toEqual([
      { path: 'Trip/bad.raw', reason: 'Couldn’t read this file: NotReadableError' },
      { path: 'mystery', reason: 'The browser didn’t hand over this item.' },
    ])
  })
})
