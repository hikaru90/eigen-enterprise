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
  memoryFolderSuggestionStore,
  refreshFolderSuggestions,
  type FolderFitDecide,
  type FolderSuggestDeps,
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

function deps(drive: FolderSuggestDeps['drive'], decide: FolderFitDecide) {
  const store = memoryFolderSuggestionStore()
  const label = vi.fn(async () => {})
  return { store, label, d: { drive, store, decide, label } satisfies FolderSuggestDeps }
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
