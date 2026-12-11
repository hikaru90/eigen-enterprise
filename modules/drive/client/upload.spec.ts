import { describe, expect, it } from 'vitest'
import { collectDropped, entriesFromPicked, planUpload, type DropSource } from './upload'

const file = (name: string, relative = '', size = 1) => {
  const f = new File([new Uint8Array(size)], name)
  if (relative) Object.defineProperty(f, 'webkitRelativePath', { value: relative })
  return f
}

/** A directory entry as the browser's drop hands it out (readEntries in batches, then an empty one). */
function dir(name: string, kids: FileSystemEntry[], batch = 2, failAfter?: number): FileSystemDirectoryEntry {
  return {
    isDirectory: true,
    isFile: false,
    name,
    createReader: () => {
      let at = 0
      return {
        readEntries: (ok: (e: FileSystemEntry[]) => void, err: (e: Error) => void) => {
          if (failAfter !== undefined && at >= failAfter) return queueMicrotask(() => err(new Error('NotFoundError')))
          const out = kids.slice(at, at + batch)
          at += batch
          // As Chrome: a later macrotask, never all in the first call.
          setTimeout(() => ok(out), 0)
        },
      }
    },
  } as unknown as FileSystemDirectoryEntry
}
function fileEntry(name: string, fail?: string, size = 1): FileSystemFileEntry {
  return {
    isDirectory: false,
    isFile: true,
    name,
    file: (ok: (f: File) => void, err: (e: Error) => void) =>
      queueMicrotask(() => (fail ? err(new Error(fail)) : ok(file(name, '', size)))),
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

describe('a dropped CAD folder arrives whole (wish a85fa3a4)', () => {
  const paths = (plan: { files: Array<{ file: File; dirs: string[] }> }) =>
    plan.files.map((e) => [...e.dirs, e.file.name].join('/')).sort()

  it('reads every batch Chrome hands out (100 at a time): 250 files in one folder, 130 in a subfolder, empty files included', async () => {
    const top = Array.from({ length: 250 }, (_, i) => fileEntry(`part-${i}.step`, undefined, i % 5 === 0 ? 0 : 10))
    const sub = Array.from({ length: 130 }, (_, i) => fileEntry(`bolt-${i}.ipt`))
    const plan = await collectDropped([{ kind: 'dir', entry: dir('Machine', [...top, dir('bolts', sub, 100)], 100) }])
    expect(plan.files).toHaveLength(380)
    expect(new Set(paths(plan)).size).toBe(380)
    expect(plan.files.filter((e) => e.file.size === 0)).toHaveLength(50)
    expect(plan.folders.map((d) => d.join('/'))).toEqual(['Machine', 'Machine/bolts'])
    expect(plan.failures).toEqual([])
  })

  it('walks several dropped folders, all of them', async () => {
    const roots = ['One', 'Two', 'Three'].map(
      (n): DropSource => ({ kind: 'dir', entry: dir(n, [fileEntry('a.txt'), dir('sub', [fileEntry('b.txt')])]) }),
    )
    const plan = await collectDropped(roots)
    expect(plan.files.map((f) => [...f.dirs, f.file.name].join('/'))).toEqual([
      'One/a.txt', 'One/sub/b.txt', 'Two/a.txt', 'Two/sub/b.txt', 'Three/a.txt', 'Three/sub/b.txt',
    ])
  })

  it('stops walking once its signal is aborted', async () => {
    const stop = new AbortController()
    const later = dir('Later', [])
    const opened: string[] = []
    const reader = later.createReader
    later.createReader = () => (opened.push('Later'), reader())
    const walking = collectDropped([{ kind: 'dir', entry: dir('One', [fileEntry('a')]) }, { kind: 'dir', entry: later }], stop.signal)
    stop.abort()
    await expect(walking).rejects.toThrow()
    expect(opened).toEqual([])
  })

  it('walks deep nesting and folders that hold only folders', async () => {
    let inner: FileSystemEntry = dir('7', [fileEntry('deep.dwg')])
    for (let depth = 6; depth >= 1; depth--) inner = dir(String(depth), [inner as FileSystemDirectoryEntry])
    const plan = await collectDropped([{ kind: 'dir', entry: dir('Project', [inner, fileEntry('top.dwg')]) }])
    expect(paths(plan)).toEqual(['Project/1/2/3/4/5/6/7/deep.dwg', 'Project/top.dwg'])
    expect(plan.folders).toHaveLength(8)
  })

  it('a folder whose listing breaks off midway keeps what was read and says the rest couldn’t be read', async () => {
    const kids = Array.from({ length: 5 }, (_, i) => fileEntry(`f${i}.stl`))
    const plan = await collectDropped([{ kind: 'dir', entry: dir('Scans', kids, 2, 4) }])
    expect(paths(plan)).toEqual(['Scans/f0.stl', 'Scans/f1.stl', 'Scans/f2.stl', 'Scans/f3.stl'])
    expect(plan.failures).toEqual([{ path: 'Scans', reason: 'Couldn’t read this folder: NotFoundError' }])
  })

  it('the folder picker: every picked file keeps its folders, empty files and 500 files alike', () => {
    const picked = Array.from({ length: 500 }, (_, i) => file(`p${i}.step`, `CAD/${i % 2 ? 'a/b' : 'c'}/p${i}.step`, i % 7 ? 3 : 0))
    const plan = planUpload(entriesFromPicked(picked))
    expect(plan.files).toHaveLength(500)
    expect(plan.folders.map((d) => d.join('/'))).toEqual(['CAD', 'CAD/c', 'CAD/a', 'CAD/a/b'])
  })
})
