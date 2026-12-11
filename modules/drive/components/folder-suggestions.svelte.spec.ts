import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { DriveItem } from '../client/api'
import FolderSuggestions from './folder-suggestions.svelte'

const { api } = vi.hoisted(() => ({
  api: {
    folderSuggestions: vi.fn(),
    refreshFolderSuggestions: vi.fn(),
    acceptFolderSuggestions: vi.fn(),
    dismissFolderSuggestions: vi.fn(),
  },
}))
// The full module (the UI kit re-exports afterNavigate, replaceState…), with this spec's spies over it.
vi.mock('$app/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  invalidateAll: vi.fn(async () => {}),
  goto: vi.fn(),
  invalidate: vi.fn(),
  afterNavigate: vi.fn(),
}))
vi.mock('../client/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../client/api')>()
  return { ...real, driveApi: { ...real.driveApi, ...api } }
})

const file = (id: string, name: string): DriveItem =>
  ({
    type: 'file',
    id,
    name,
    parentId: null,
    ownerId: 'alice',
    updatedAt: '2026-11-04T10:00:00.000Z',
    trashedAt: null,
    archivedAt: null,
    archivedBy: null,
  }) as unknown as DriveItem

const receipts = {
  id: 'n1',
  name: 'Reisekosten',
  parentPath: 'My drive',
  files: [file('a', 'taxi.pdf'), file('b', 'hotel.pdf')],
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
})

describe('folder suggestions: new folders', () => {
  it('shows a new-folder suggestion as such, with its file count; accept makes it and it leaves the list', async () => {
    api.folderSuggestions.mockResolvedValue({ suggestions: [], newFolders: [receipts] })
    api.acceptFolderSuggestions.mockResolvedValue({
      moved: [
        { id: 'n1', file: receipts.files[0], folderId: 'f9' },
        { id: 'n1', file: receipts.files[1], folderId: 'f9' },
      ],
      createdFolders: [
        { id: 'n1', folder: { ...file('f9', 'Reisekosten'), type: 'folder' }, reused: false },
      ],
      errors: [],
    })
    render(FolderSuggestions)
    await expect
      .element(page.getByTestId('drive-folder-suggestions-toggle'))
      .toHaveTextContent('(1)')
    await page.getByTestId('drive-folder-suggestions-toggle').click()
    await expect
      .element(page.getByTestId('drive-new-folder-suggestion-title'))
      .toHaveTextContent('New folder: Reisekosten')
    await expect
      .element(page.getByTestId('drive-new-folder-suggestion'))
      .toHaveTextContent('2 files')
    await expect
      .element(page.getByTestId('drive-new-folder-suggestion'))
      .toHaveTextContent('taxi.pdf, hotel.pdf')
    await page.getByTestId('drive-new-folder-suggestion-accept').click()
    expect(api.acceptFolderSuggestions).toHaveBeenCalledWith(['n1'])
    await expect
      .element(page.getByTestId('drive-folder-suggestions-notice'))
      .toHaveTextContent('Created 1 new folder. Moved 2 files.')
    await expect.element(page.getByTestId('drive-new-folder-suggestion')).not.toBeInTheDocument()
  })

  it('dismiss drops the new-folder suggestion', async () => {
    api.folderSuggestions.mockResolvedValue({ suggestions: [], newFolders: [receipts] })
    api.dismissFolderSuggestions.mockResolvedValue({ dismissed: ['n1'], errors: [] })
    render(FolderSuggestions)
    await page.getByTestId('drive-folder-suggestions-toggle').click()
    await page.getByTestId('drive-new-folder-suggestion-dismiss').click()
    expect(api.dismissFolderSuggestions).toHaveBeenCalledWith(['n1'])
    await expect.element(page.getByTestId('drive-new-folder-suggestion')).not.toBeInTheDocument()
  })

  it('a refresh with no folders yet but a group found says so', async () => {
    api.folderSuggestions.mockResolvedValue({ suggestions: [], newFolders: [] })
    api.refreshFolderSuggestions.mockResolvedValue({
      considered: 0,
      more: false,
      folders: 0,
      suggestions: [],
      newFolders: [receipts],
    })
    render(FolderSuggestions)
    await page.getByTestId('drive-folder-suggestions-refresh').click()
    await expect
      .element(page.getByTestId('drive-folder-suggestions-notice'))
      .toHaveTextContent('1 new folder suggested')
    await expect.element(page.getByTestId('drive-new-folder-suggestion')).toBeInTheDocument()
  })
})
