import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { diskBlobStore } from '$lib/server/drive-files/storage'
import type { FolderFitInput } from './decision-kinds'
import { driveFolderFit } from './decision-kinds'
import {
  acceptFolderSuggestions,
  dismissFolderSuggestions,
  listFolderSuggestions,
  listNewFolderSuggestions,
  memoryFolderSuggestionStore,
  parseFolderNames,
  refreshFolderSuggestions,
  type FolderFitDecide,
  type FolderSuggestDeps,
  type NewFolderName,
  type NewFolderEmbed,
} from './folder-suggest'
import { memoryEditLockStore } from './locks'
import { memoryDriveAccess } from './memory-access'
import { createDriveService, type Actor } from './service'
import { memoryDriveStore } from './store'

/**
 * Sort loose files into folders (wish b6549cf1): Jev (drive.folder_fit, fits/does_not_fit per
 * folder) picks among the person's own folders; the most confident fit is a pending suggestion,
 * none is no suggestion. Nothing moves until accepted; dismissing never comes back.
 */

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const alice: Actor = { kind: 'user', userId: 'alice' }
const bob: Actor = { kind: 'user', userId: 'bob' }
const text = (s: string) => new TextEncoder().encode(s)

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'drive-folder-suggest-'))
  dirs.push(dir)
  let t = Date.parse('2026-11-01T10:00:00Z')
  const drive = createDriveService({
    store: memoryDriveStore(),
    blobs: diskBlobStore(dir, Buffer.alloc(32, 7)),
    access: memoryDriveAccess({ users: { alice: { role: 'member', name: 'Alice' }, bob: { role: 'member', name: 'Bob' } } }),
    maxUploadBytes: 1 << 20,
    locks: memoryEditLockStore(),
    now: () => new Date((t += 1000)),
  })
  const invoices = await drive.createFolder(alice, null, 'Invoices')
  const acme = await drive.createFolder(alice, invoices.id, 'Acme')
  const travel = await drive.createFolder(alice, null, 'Travel')
  await drive.upload(alice, invoices.id, { name: 'invoice-2026-10.pdf', bytes: text('x'), mime: null }, 'fail')
  const loose = await drive.upload(alice, null, { name: 'invoice-acme-11.pdf', bytes: text('y'), mime: null }, 'fail')
  const other = await drive.upload(alice, null, { name: 'notes.md', bytes: text('z'), mime: null }, 'fail')
  await drive.upload(bob, null, { name: 'bobs.md', bytes: text('b'), mime: null }, 'fail')
  return { drive, invoices, acme, travel, loose, other }
}

/** Jev says `fits` with the given confidence for the folder ids named per file name; the rest does_not_fit. */
function jev(fits: Record<string, Record<string, number>>) {
  let n = 0
  const fn = vi.fn(async (items: FolderFitInput[]) =>
    items.map((i) => {
      const c = fits[i.file.name]?.[i.folder.id]
      return { decisionId: `d${++n}`, choice: c === undefined ? ('does_not_fit' as const) : ('fits' as const), confidence: c ?? 0.9 }
    }),
  )
  return fn
}

/** Each file name gets the vector named for it; unnamed ones a vector of their own (orthogonal to all). */
function vectors(byName: Record<string, number[]> = {}) {
  let own = 0
  return vi.fn<NewFolderEmbed>(async (texts) =>
    texts.map((t) => {
      const name = /^Name: (.*)$/m.exec(t)![1]!
      if (byName[name]) return byName[name]!
      const v = new Array(64).fill(0)
      v[10 + own++] = 1
      return v
    }),
  )
}

function namer(names: string[] = []) {
  return vi.fn<NewFolderName>(async (groups) => groups.map((_, n) => names[n] ?? `Group ${n + 1}`))
}

function deps(drive: FolderSuggestDeps['drive'], decide: FolderFitDecide, more: Partial<Pick<FolderSuggestDeps, 'embed' | 'nameFolders'>> = {}) {
  const store = memoryFolderSuggestionStore()
  const label = vi.fn(async () => {})
  return { store, label, d: { drive, store, decide, label, embed: more.embed ?? vectors(), nameFolders: more.nameFolders ?? namer() } satisfies FolderSuggestDeps }
}

describe('refreshFolderSuggestions', () => {
  it('asks Jev once per loose file of the person, one question per own folder, and keeps the most confident fit', async () => {
    const s = await setup()
    const decide = jev({ 'invoice-acme-11.pdf': { [s.invoices.id]: 0.7, [s.acme.id]: 0.95 } })
    const { d, store } = deps(s.drive, decide)
    const out = await refreshFolderSuggestions(d, alice)
    expect(decide).toHaveBeenCalledTimes(2)
    const [items, owner] = decide.mock.calls[0]!
    expect(owner).toBe('alice')
    expect((items as FolderFitInput[]).map((i) => i.folder.path).sort()).toEqual(['My drive / Invoices', 'My drive / Invoices / Acme', 'My drive / Travel'])
    expect((items as FolderFitInput[]).find((i) => i.folder.id === s.invoices.id)!.folder.sample).toEqual(['Acme/', 'invoice-2026-10.pdf'])
    expect(out).toMatchObject({ considered: 2, more: false, folders: 3 })
    expect(out.suggestions).toHaveLength(1)
    expect(out.suggestions[0]).toMatchObject({ file: { id: s.loose.id }, folder: { id: s.acme.id }, folderPath: 'My drive / Invoices / Acme', confidence: 0.95 })
    expect(store.rows()).toEqual([expect.objectContaining({ decisionId: expect.any(String), status: 'pending', ownerId: 'alice' })])
    // Nothing moved.
    expect((await s.drive.listFolder(alice, null)).items.filter((i) => i.type === 'file').map((f) => f.name).sort()).toEqual(['invoice-acme-11.pdf', 'notes.md'])
  })

  it('no folders: Jev is not asked and nothing is suggested', async () => {
    const s = await setup()
    const decide = jev({})
    const { d } = deps(s.drive, decide)
    const out = await refreshFolderSuggestions(d, bob)
    expect(decide).not.toHaveBeenCalled()
    expect(out).toMatchObject({ considered: 0, folders: 0, suggestions: [] })
  })

  it('a dismissed pair is never asked about again', async () => {
    const s = await setup()
    const { d } = deps(s.drive, jev({ 'invoice-acme-11.pdf': { [s.acme.id]: 0.9 } }))
    const first = await refreshFolderSuggestions(d, alice)
    await dismissFolderSuggestions(d, alice, [first.suggestions[0]!.id])
    const decide = jev({ 'invoice-acme-11.pdf': { [s.acme.id]: 0.9 } })
    const again = await refreshFolderSuggestions({ ...d, decide }, alice)
    expect(again.suggestions).toEqual([])
    const asked = decide.mock.calls.flatMap(([items]) => items as FolderFitInput[]).filter((i) => i.file.id === s.loose.id)
    expect(asked.map((i) => i.folder.id)).not.toContain(s.acme.id)
  })
})

describe('accept and dismiss', () => {
  it('accept moves the file into the folder and labels the decision fits; the suggestion is gone', async () => {
    const s = await setup()
    const { d, label } = deps(s.drive, jev({ 'invoice-acme-11.pdf': { [s.acme.id]: 0.9 } }))
    const { suggestions } = await refreshFolderSuggestions(d, alice)
    const out = await acceptFolderSuggestions(d, alice, [suggestions[0]!.id])
    expect(out.errors).toEqual([])
    expect(out.moved[0]).toMatchObject({ folderId: s.acme.id, file: { id: s.loose.id, parentId: s.acme.id } })
    expect(label).toHaveBeenCalledWith('alice', expect.any(String), 'fits')
    expect(await listFolderSuggestions(d, alice)).toEqual([])
    const again = await acceptFolderSuggestions(d, alice, [suggestions[0]!.id])
    expect(again.errors).toHaveLength(1)
  })

  it('dismiss moves nothing and labels does_not_fit; another person cannot act on the suggestion', async () => {
    const s = await setup()
    const { d, label } = deps(s.drive, jev({ 'invoice-acme-11.pdf': { [s.acme.id]: 0.9 } }))
    const { suggestions } = await refreshFolderSuggestions(d, alice)
    expect((await acceptFolderSuggestions(d, bob, [suggestions[0]!.id])).errors).toHaveLength(1)
    const out = await dismissFolderSuggestions(d, alice, [suggestions[0]!.id])
    expect(out).toEqual({ dismissed: [suggestions[0]!.id], errors: [] })
    expect(label).toHaveBeenCalledWith('alice', expect.any(String), 'does_not_fit')
    expect((await s.drive.listFolder(alice, null)).items.map((f) => f.id)).toContain(s.loose.id)
  })

  it('a file moved by hand drops out of the list', async () => {
    const s = await setup()
    const { d } = deps(s.drive, jev({ 'invoice-acme-11.pdf': { [s.acme.id]: 0.9 } }))
    await refreshFolderSuggestions(d, alice)
    await s.drive.move(alice, 'file', s.loose.id, s.travel.id)
    expect(await listFolderSuggestions(d, alice)).toEqual([])
  })
})

describe('new folders for loose files no folder fits', () => {
  async function receipts() {
    const s = await setup()
    const a = await s.drive.upload(alice, null, { name: 'taxi-berlin.pdf', bytes: text('1'), mime: null }, 'fail')
    const b = await s.drive.upload(alice, null, { name: 'hotel-hamburg.pdf', bytes: text('2'), mime: null }, 'fail')
    const c = await s.drive.upload(alice, null, { name: 'train-munich.pdf', bytes: text('3'), mime: null }, 'fail')
    // Travel receipts lie close together; notes.md and the Acme invoice elsewhere.
    const embed = vectors({ 'taxi-berlin.pdf': [1, 0.1, 0], 'hotel-hamburg.pdf': [1, 0, 0.1], 'train-munich.pdf': [0.95, 0.05, 0.05] })
    return { ...s, a, b, c, embed }
  }

  it('groups the files Jev fit nowhere by their vectors, the LLM names the group, and nothing moves', async () => {
    const s = await receipts()
    const nameFolders = namer(['Reisekosten'])
    const { d, store } = deps(s.drive, jev({ 'invoice-acme-11.pdf': { [s.acme.id]: 0.9 } }), { embed: s.embed, nameFolders })
    const out = await refreshFolderSuggestions(d, alice)
    // Only the files no existing folder fits are grouped (the Acme invoice went to its folder).
    const embedded = s.embed.mock.calls[0]![0].map((t) => /^Name: (.*)$/m.exec(t)![1])
    expect(embedded.sort()).toEqual(['hotel-hamburg.pdf', 'notes.md', 'taxi-berlin.pdf', 'train-munich.pdf'])
    expect(s.embed.mock.calls[0]![1]).toBe('alice')
    expect(nameFolders).toHaveBeenCalledTimes(1)
    expect(nameFolders.mock.calls[0]![0]).toEqual([{ files: expect.arrayContaining([expect.objectContaining({ name: 'taxi-berlin.pdf' })]) }])
    expect(out.suggestions).toHaveLength(1)
    expect(out.newFolders).toHaveLength(1)
    expect(out.newFolders[0]).toMatchObject({ name: 'Reisekosten', parentPath: 'My drive' })
    expect(out.newFolders[0]!.files.map((f) => f.id).sort()).toEqual([s.a.id, s.b.id, s.c.id].sort())
    expect(store.newRows()).toEqual([expect.objectContaining({ status: 'pending', ownerId: 'alice', name: 'Reisekosten' })])
    expect((await s.drive.listFolder(alice, null)).items.filter((i) => i.type === 'folder').map((f) => f.name).sort()).toEqual(['Invoices', 'Travel'])
  })

  it('a person with no folders yet still gets new folders (Jev is not asked)', async () => {
    const s = await setup()
    await s.drive.upload(bob, null, { name: 'bobs-2.md', bytes: text('c'), mime: null }, 'fail')
    const decide = jev({})
    const { d } = deps(s.drive, decide, { embed: vectors({ 'bobs.md': [1, 0], 'bobs-2.md': [1, 0.05] }), nameFolders: namer(['Notizen']) })
    const out = await refreshFolderSuggestions(d, bob)
    expect(decide).not.toHaveBeenCalled()
    expect(out.newFolders.map((n) => n.name)).toEqual(['Notizen'])
  })

  it('a lone file is no group: no vectors and no name are asked for', async () => {
    const s = await setup()
    const embed = vectors()
    const nameFolders = namer()
    const { d } = deps(s.drive, jev({ 'invoice-acme-11.pdf': { [s.acme.id]: 0.9 } }), { embed, nameFolders })
    const out = await refreshFolderSuggestions(d, alice)
    expect(embed).not.toHaveBeenCalled()
    expect(nameFolders).not.toHaveBeenCalled()
    expect(out.newFolders).toEqual([])
  })

  it('accept creates the folder at the top of My drive and moves the files in; the suggestion is gone', async () => {
    const s = await receipts()
    const { d, store } = deps(s.drive, jev({}), { embed: s.embed, nameFolders: namer(['Reisekosten']) })
    const { newFolders } = await refreshFolderSuggestions(d, alice)
    const out = await acceptFolderSuggestions(d, alice, [newFolders[0]!.id])
    expect(out.errors).toEqual([])
    expect(out.createdFolders).toEqual([{ id: newFolders[0]!.id, folder: expect.objectContaining({ name: 'Reisekosten', parentId: null }), reused: false }])
    const folderId = out.createdFolders[0]!.folder.id
    expect(out.moved.map((m) => m.file.id).sort()).toEqual([s.a.id, s.b.id, s.c.id].sort())
    expect(out.moved.every((m) => m.folderId === folderId && m.id === newFolders[0]!.id)).toBe(true)
    expect((await s.drive.listFolder(alice, folderId)).items.map((i) => i.name).sort()).toEqual(['hotel-hamburg.pdf', 'taxi-berlin.pdf', 'train-munich.pdf'])
    expect(store.newRows()[0]).toMatchObject({ status: 'accepted', folderId })
    expect((await listFolderSuggestions(d, alice))).toEqual([])
    expect((await listNewFolderSuggestions(d, alice))).toEqual([])
    expect((await acceptFolderSuggestions(d, alice, [newFolders[0]!.id])).errors).toHaveLength(1)
  })

  it('a top-level folder of that exact name made meanwhile is used instead of a second one', async () => {
    const s = await receipts()
    const { d } = deps(s.drive, jev({}), { embed: s.embed, nameFolders: namer(['Reisekosten']) })
    const { newFolders } = await refreshFolderSuggestions(d, alice)
    const made = await s.drive.createFolder(alice, null, 'Reisekosten')
    const out = await acceptFolderSuggestions(d, alice, [newFolders[0]!.id])
    expect(out.createdFolders).toEqual([{ id: newFolders[0]!.id, folder: expect.objectContaining({ id: made.id }), reused: true }])
    expect((await s.drive.listFolder(alice, null)).items.filter((i) => i.name === 'Reisekosten')).toHaveLength(1)
  })

  it('a file moved away meanwhile is reported, the rest still move; fewer than two left drops the suggestion from the list', async () => {
    const s = await receipts()
    const { d } = deps(s.drive, jev({}), { embed: s.embed, nameFolders: namer(['Reisekosten']) })
    const { newFolders } = await refreshFolderSuggestions(d, alice)
    await s.drive.move(alice, 'file', s.a.id, s.travel.id)
    await s.drive.move(alice, 'file', s.b.id, s.travel.id)
    expect(await listNewFolderSuggestions(d, alice)).toEqual([])
    const out = await acceptFolderSuggestions(d, alice, [newFolders[0]!.id])
    expect(out.moved.map((m) => m.file.id)).toEqual([s.c.id])
    expect(out.errors).toHaveLength(2)
  })

  it('dismiss creates nothing, and the same files are not grouped again', async () => {
    const s = await receipts()
    const { d } = deps(s.drive, jev({}), { embed: s.embed, nameFolders: namer(['Reisekosten']) })
    const { newFolders } = await refreshFolderSuggestions(d, alice)
    expect(await dismissFolderSuggestions(d, alice, [newFolders[0]!.id])).toEqual({ dismissed: [newFolders[0]!.id], errors: [] })
    expect((await s.drive.listFolder(alice, null)).items.filter((i) => i.type === 'folder')).toHaveLength(2)
    const again = await refreshFolderSuggestions(d, alice)
    expect(again.newFolders).toEqual([])
  })

  it('a name the LLM gives that is no usable folder name fails loud', async () => {
    const s = await receipts()
    const { d } = deps(s.drive, jev({}), { embed: s.embed, nameFolders: vi.fn<NewFolderName>(async () => ['']) })
    await expect(refreshFolderSuggestions(d, alice)).rejects.toThrow(/folder name/)
  })
})

describe('parseFolderNames', () => {
  it('reads one name per group, in order, and rejects anything else', () => {
    expect(parseFolderNames('{"names":["Reisekosten","Verträge"]}', 2)).toEqual(['Reisekosten', 'Verträge'])
    expect(() => parseFolderNames('{"names":["A"]}', 2)).toThrow()
    expect(() => parseFolderNames('{"names":["a/b","c"]}', 2)).toThrow()
    expect(() => parseFolderNames('not json', 1)).toThrow()
  })
})

describe('drive.folder_fit', () => {
  it('reads the file as the shared state and each folder as its question', () => {
    const input: FolderFitInput = {
      ownerId: 'alice',
      file: { id: 'f1', name: 'invoice.pdf', type: 'application/pdf', dated: '2026-11-01' },
      folder: { id: 'd1', path: 'My drive / Invoices', files: 3, sample: ['a.pdf'] },
    }
    expect(driveFolderFit.batch!.state(input)).toContain('invoice.pdf')
    expect(driveFolderFit.batch!.state(input)).not.toContain('Invoices')
    expect(driveFolderFit.batch!.question(input)).toContain('My drive / Invoices')
    expect(driveFolderFit.logInput(input)).toEqual({ fileId: 'f1', fileName: 'invoice.pdf', folderId: 'd1', folderPath: 'My drive / Invoices' })
  })
})
