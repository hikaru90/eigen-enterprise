import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { DriveItem, UploadResult } from '../client/api'
import { DRIVE_UPLOADS_KEY } from '../client/drive-uploads'
import DriveBrowser from './drive-browser.svelte'

/**
 * Uploading in Drive (owner, 2026-12-03: "it only allows uploads of folders";
 * "locking the UI while a file uploads is absolutely terrible"): the Upload
 * control picks files at every width, and uploads never hold the page.
 */

const { invalidateAllMock, invalidateMock, send, api } = vi.hoisted(() => ({
  invalidateAllMock: vi.fn(),
  invalidateMock: vi.fn(),
  send: vi.fn(),
  api: { createFolder: vi.fn(), readText: vi.fn() },
}))
// The full module (the UI kit re-exports afterNavigate, replaceState…), with this spec's spies over it.
vi.mock('$app/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  goto: vi.fn(),
  invalidate: invalidateMock,
  invalidateAll: invalidateAllMock,
  afterNavigate: vi.fn(),
  beforeNavigate: vi.fn(),
}))
vi.mock('$app/paths', () => ({ base: '', resolve: (path: string) => path }))
vi.mock('../client/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../client/api')>()
  return { ...real, driveApi: { ...real.driveApi, ...api } }
})
vi.mock('../client/upload-xhr', () => ({ xhrUpload: (...args: unknown[]) => send(...args) }))

const at = '2026-12-01T10:00:00.000Z'
const existing: DriveItem & { canEdit: boolean } = {
  type: 'file',
  id: 'e1',
  name: 'old.txt',
  parentId: 'f0',
  ownerId: 'u1',
  updatedAt: at,
  trashedAt: null,
  size: 10,
  canEdit: true,
}
const landedAs = (f: File): UploadResult => ({
  uploaded: [{ ...existing, id: `u-${f.name}`, name: f.name, size: f.size, outcome: 'created' }],
  errors: [],
  conflicts: [],
})
const props = {
  company: null,
  folderId: 'f0',
  path: [{ id: 'f0', name: 'Top' }],
  items: [existing],
  canEdit: true,
}

/** A server whose uploads wait until the test lets each one through. */
function heldServer() {
  const pending: Array<{
    file: File
    release: () => void
    signal: AbortSignal
    progress: (l: number, t: number) => void
  }> = []
  send.mockImplementation(
    (
      _folderId: string | null,
      file: File,
      _mode: string,
      progress: (l: number, t: number) => void,
      signal: AbortSignal,
    ) =>
      new Promise<UploadResult>((ok, fail) => {
        pending.push({ file, release: () => ok(landedAs(file)), signal, progress })
        signal.addEventListener('abort', () =>
          fail(Object.assign(new Error('cancelled'), { name: 'UploadCancelled' })),
        )
      }),
  )
  return pending
}

/** Picks these files in the multi-file picker, as the browser does after the person chose them. */
function choose(testid: 'drive-upload-input' | 'drive-upload-folder-input', files: File[]) {
  const input = page.getByTestId(testid).element() as HTMLInputElement
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}
const files = (...names: string[]) => names.map((n) => new File(['hello'], n))
const rowNames = () =>
  page
    .getByTestId('drive-row')
    .elements()
    .map((el) => el.getAttribute('data-name'))

beforeEach(() => {
  localStorage.clear()
  vi.resetAllMocks()
  delete (globalThis as Record<symbol, unknown>)[DRIVE_UPLOADS_KEY]
})
afterEach(() => vi.restoreAllMocks())

describe('the Upload control picks files, at every width', () => {
  for (const width of [390, 768, 1280]) {
    it(`${width}px: clicking Upload opens the multi-file picker, never the folder picker`, async () => {
      await page.viewport(width, 800)
      const clicked: HTMLInputElement[] = []
      vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
        this: HTMLInputElement,
      ) {
        clicked.push(this)
      })
      render(DriveBrowser, { props })
      const upload = page.getByTestId('drive-upload')
      // Named and explained at every width, not only where its label fits.
      await expect.element(upload).toHaveAccessibleName('Upload files')
      await expect.element(upload).toHaveAttribute('title', 'Upload files')
      // Nothing sits on top of it: the element at its centre is the button (or its icon).
      const box = upload.element().getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      expect(hit?.closest('[data-testid="drive-upload"]')).toBe(upload.element())
      // A real pointer click (Playwright's, which fails if another element would take it).
      await upload.click()
      expect(clicked).toHaveLength(1)
      expect(clicked[0]!.getAttribute('data-testid')).toBe('drive-upload-input')
      expect(clicked[0]!.multiple).toBe(true)
      expect(clicked[0]!.webkitdirectory).toBe(false)
      expect(clicked[0]!.hasAttribute('webkitdirectory')).toBe(false)
    })
  }

  it('the folder picker is the secondary choice: Upload ▾ → Folder…; Files… is there too', async () => {
    const clicked: HTMLInputElement[] = []
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement,
    ) {
      clicked.push(this)
    })
    render(DriveBrowser, { props })
    await expect
      .element(page.getByTestId('drive-upload-more'))
      .toHaveAccessibleName('More ways to upload')
    await page.getByTestId('drive-upload-more').click()
    await expect.element(page.getByRole('menuitem', { name: 'Files…' })).toBeInTheDocument()
    await page.getByRole('menuitem', { name: 'Folder…' }).click()
    expect(clicked.map((el) => [el.getAttribute('data-testid'), el.webkitdirectory])).toEqual([
      ['drive-upload-folder-input', true],
    ])
    await page.getByTestId('drive-upload-more').click()
    await page.getByRole('menuitem', { name: 'Files…' }).click()
    expect(clicked[1]!.getAttribute('data-testid')).toBe('drive-upload-input')
    expect(clicked[1]!.multiple).toBe(true)
  })

  it('plain files chosen upload into the folder that is open, and no folder is created', async () => {
    send.mockImplementation(async (_folderId: string | null, f: File) => landedAs(f))
    render(DriveBrowser, { props })
    choose('drive-upload-input', files('a.txt', 'b.pdf'))
    await expect.poll(() => send.mock.calls.length).toBe(2)
    expect(send.mock.calls.map(([id, f, mode]) => [id, (f as File).name, mode])).toEqual([
      ['f0', 'a.txt', 'fail'],
      ['f0', 'b.pdf', 'fail'],
    ])
    expect(api.createFolder).not.toHaveBeenCalled()
    await expect
      .element(page.getByTestId('drive-upload-note'))
      .toHaveTextContent('Uploaded 2 files.')
  })

  it('files dropped anywhere on the Drive view (the toolbar too) upload here, with a visible drop target', async () => {
    send.mockImplementation(async (_folderId: string | null, f: File) => landedAs(f))
    render(DriveBrowser, { props })
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'dropped.txt'))
    const toolbar = page.getByTestId('drive-toolbar').element()
    for (const type of ['dragenter', 'dragover'])
      toolbar.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }),
      )
    await expect
      .element(page.getByTestId('drive-drop-overlay'))
      .toHaveTextContent('Drop to upload to Top')
    toolbar.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }),
    )
    await expect
      .poll(() => send.mock.calls.map(([id, f]) => [id, (f as File).name]))
      .toEqual([['f0', 'dropped.txt']])
  })
})

describe('uploads never hold the page', () => {
  it('while files upload nothing is disabled; more uploads join the queue, 3 at a time', async () => {
    const pending = heldServer()
    render(DriveBrowser, { props })
    choose('drive-upload-input', files('1.txt', '2.txt', '3.txt', '4.txt'))
    await expect.poll(() => pending.length).toBe(3)
    const controls = [
      'drive-upload',
      'drive-upload-more',
      'drive-new',
      'drive-new-folder-button',
      'drive-search',
      'drive-view-grid',
    ]
    for (const id of controls) await expect.element(page.getByTestId(id)).toBeEnabled()
    expect(page.getByRole('button', { disabled: true }).elements()).toHaveLength(0)
    // Another upload while the first runs: queued, not refused.
    choose('drive-upload-input', files('5.txt'))
    await expect
      .element(page.getByTestId('drive-upload-summary'))
      .toHaveTextContent('0 of 5 uploaded')
    expect(pending).toHaveLength(3)
    pending[0]!.release()
    await expect
      .poll(() => pending.map((p) => p.file.name))
      .toEqual(['1.txt', '2.txt', '3.txt', '4.txt'])
    expect(page.getByTestId('drive-error').elements()).toHaveLength(0)
  })

  it('shows each file’s bytes as they go, and the whole', async () => {
    const pending = heldServer()
    render(DriveBrowser, { props })
    choose('drive-upload-input', [new File([new Uint8Array(200)], 'big.bin')])
    await expect.poll(() => pending.length).toBe(1)
    pending[0]!.progress(50, 200)
    const job = page.getByTestId('drive-upload-job')
    await expect.element(job).toHaveAttribute('data-status', 'uploading')
    await expect.element(job).toHaveTextContent('25 %')
    await expect
      .element(page.getByTestId('drive-upload-total-progress'))
      .toHaveAttribute('value', '25')
  })

  it('each file shows in the listing the moment it landed; the listing alone refreshes, once for the batch', async () => {
    const pending = heldServer()
    render(DriveBrowser, { props })
    choose('drive-upload-input', files('a.txt', 'b.txt'))
    await expect.poll(() => pending.length).toBe(2)
    pending[0]!.release()
    // No reload happened (the page's data is unchanged) and a.txt is listed already.
    await expect.poll(rowNames).toEqual(['old.txt', 'a.txt'])
    expect(invalidateMock).not.toHaveBeenCalled()
    pending[1]!.release()
    await expect.poll(rowNames).toEqual(['old.txt', 'a.txt', 'b.txt'])
    await expect
      .poll(() => invalidateMock.mock.calls.map(([k]) => k))
      .toEqual(['drive:listing', 'drive:storage'])
    expect(invalidateAllMock).not.toHaveBeenCalled()
  })

  it('Cancel stops a file on its way; Retry sends a failed one again', async () => {
    const pending = heldServer()
    render(DriveBrowser, { props })
    choose('drive-upload-input', files('a.txt'))
    await expect.poll(() => pending.length).toBe(1)
    await page.getByRole('button', { name: 'Cancel uploading a.txt' }).click()
    expect(pending[0]!.signal.aborted).toBe(true)
    await expect
      .element(page.getByTestId('drive-upload-job'))
      .toHaveAttribute('data-status', 'cancelled')
    await page.getByRole('button', { name: 'Retry uploading a.txt' }).click()
    await expect.poll(() => pending.length).toBe(2)
    pending[1]!.release()
    await expect
      .element(page.getByTestId('drive-upload-job'))
      .toHaveAttribute('data-status', 'done')
  })

  it('Cancel all stops everything running and waiting; finished files stay', async () => {
    const pending = heldServer()
    render(DriveBrowser, { props })
    choose('drive-upload-input', files('1.txt', '2.txt', '3.txt', '4.txt', '5.txt'))
    await expect.poll(() => pending.length).toBe(3)
    pending[0]!.release()
    await expect.poll(() => pending.length).toBe(4)
    await page.getByRole('button', { name: 'Cancel all' }).click()
    const statuses = () =>
      page
        .getByTestId('drive-upload-job')
        .elements()
        .map((el) => el.getAttribute('data-status'))
    await expect
      .poll(statuses)
      .toEqual(['done', 'cancelled', 'cancelled', 'cancelled', 'cancelled'])
    expect(pending.slice(1).every((p) => p.signal.aborted)).toBe(true)
    expect(pending).toHaveLength(4)
    await expect.element(page.getByTestId('drive-upload-cancel-all')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('drive-upload-clear')).toBeVisible()
  })

  it('a failure is shown with its reason, never swallowed', async () => {
    send.mockRejectedValue(new Error('The connection broke off before “a.txt” was uploaded.'))
    render(DriveBrowser, { props })
    choose('drive-upload-input', files('a.txt'))
    await expect
      .element(page.getByTestId('drive-upload-job'))
      .toHaveAttribute('data-status', 'failed')
    await expect
      .element(page.getByTestId('drive-upload-job-status'))
      .toHaveTextContent('The connection broke off before “a.txt” was uploaded.')
    await expect
      .element(page.getByTestId('drive-upload-summary'))
      .toHaveTextContent('0 of 1 uploaded · 1 not uploaded')
  })

  it('a name clash holds only that file: the dialog asks while the others finish', async () => {
    send.mockImplementation(async (_folderId: string | null, f: File, mode: string) =>
      f.name === 'old.txt' && mode === 'fail'
        ? {
            uploaded: [],
            errors: [],
            conflicts: [{ name: f.name, error: '“old.txt” already exists in Top.', existing }],
          }
        : landedAs(f),
    )
    render(DriveBrowser, { props })
    choose('drive-upload-input', files('old.txt', 'new.txt'))
    await expect
      .element(page.getByTestId('drive-upload-conflict'))
      .toHaveTextContent('“old.txt” already exists in Top.')
    await expect.poll(rowNames).toContain('new.txt')
    await page.getByTestId('drive-upload-conflict-keep').click()
    await expect
      .poll(() => send.mock.calls.map(([, f, mode]) => `${(f as File).name}:${mode}`))
      .toEqual(['old.txt:fail', 'new.txt:fail', 'old.txt:keep_both'])
  })

  it('uploads outlive the page that started them: another Drive page shows them and gets their rows', async () => {
    const pending = heldServer()
    const first = render(DriveBrowser, { props })
    choose('drive-upload-input', files('a.txt'))
    await expect.poll(() => pending.length).toBe(1)
    // Opening another folder: Drive's pages are separate islands; this page goes away.
    first.unmount()
    render(DriveBrowser, { props: { ...props, folderId: 'f0', items: [existing] } })
    await expect
      .element(page.getByTestId('drive-upload-job'))
      .toHaveAttribute('data-status', 'uploading')
    expect(pending[0]!.signal.aborted).toBe(false)
    pending[0]!.release()
    await expect.poll(rowNames).toEqual(['old.txt', 'a.txt'])
  })
})

/** A fake dropped folder tree: `{ name: content | subtree }`; readEntries hands out at most 100 at a time. */
type Tree = { [name: string]: string | Tree }
function entryOf(name: string, node: string | Tree): FileSystemEntry {
  if (typeof node === 'string')
    return {
      name,
      isFile: true,
      isDirectory: false,
      file: (ok: (f: File) => void) => setTimeout(() => ok(new File([node], name)), 0),
    } as unknown as FileSystemEntry
  const kids = Object.entries(node).map(([n, c]) => entryOf(n, c))
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      let at = 0
      return {
        readEntries: (ok: (b: FileSystemEntry[]) => void) =>
          setTimeout(() => {
            const batch = kids.slice(at, at + 100)
            at += batch.length
            ok(batch)
          }, 0),
      }
    },
  } as unknown as FileSystemEntry
}
/** A drop whose items vanish once the drop handler returns, as browsers do. */
function folderDrop(roots: Record<string, string | Tree>) {
  let live = true
  const items = Object.entries(roots).map(([n, c]) => {
    const entry = entryOf(n, c)
    return {
      kind: 'file',
      type: '',
      webkitGetAsEntry: () => (live ? entry : null),
      getAsFile: () => (live && entry.isFile ? new File([c as string], n) : null),
    }
  })
  const data = {
    types: ['Files'],
    items,
    files: [],
    dropEffect: 'copy',
    effectAllowed: 'all',
  } as unknown as DataTransfer
  return { data, end: () => (live = false) }
}
function dropOn(el: Element, data: DataTransfer, end: () => void) {
  for (const type of ['dragenter', 'dragover', 'drop']) {
    const ev = new DragEvent(type, { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'dataTransfer', { value: data })
    el.dispatchEvent(ev)
  }
  end()
}

describe('one upload path for files and folders, recursive (wish 39774b9d)', () => {
  function folderServer() {
    let n = 0
    api.createFolder.mockImplementation(async (parentId: string | null, name: string) => ({
      type: 'folder',
      id: `d${++n}-${name}`,
      name,
      parentId,
      ownerId: 'u1',
      updatedAt: at,
      trashedAt: null,
    }))
    send.mockImplementation(async (_folderId: string | null, f: File) => landedAs(f))
  }
  const sent = () => send.mock.calls.map(([id, f]) => `${id}:${(f as File).name}`).sort()

  it('a dropped mix of a file and a nested folder (150 files, an empty folder) uploads every file into its own folder', async () => {
    folderServer()
    render(DriveBrowser, { props })
    const many: Tree = {}
    for (let i = 0; i < 150; i++) many[`p${i}.txt`] = 'x'
    const { data, end } = folderDrop({
      'loose.txt': 'l',
      Trip: { 'a.jpg': 'a', 'day 1': { 'b.jpg': 'b', deep: { 'c.jpg': 'c' } }, empty: {}, many },
    })
    dropOn(page.getByTestId('drive-dropzone').element(), data, end)
    await expect.poll(() => send.mock.calls.length, { timeout: 10_000 }).toBe(154)
    const folders = api.createFolder.mock.calls.map(([p, n]) => `${p}>${n}`).sort()
    expect(folders).toEqual(
      ['d1-Trip>day 1', 'd1-Trip>empty', 'd1-Trip>many', 'd2-day 1>deep', 'f0>Trip'].sort(),
    )
    const s = sent()
    expect(s).toContain('f0:loose.txt')
    expect(s).toContain('d1-Trip:a.jpg')
    expect(s.filter((x) => x.startsWith('d') && x.includes('day 1:'))).toEqual([
      expect.stringMatching(/day 1:b\.jpg$/),
    ])
    expect(s.filter((x) => x.endsWith(':c.jpg'))).toEqual([expect.stringMatching(/deep:c\.jpg$/)])
    expect(s.filter((x) => x.includes('-many:'))).toHaveLength(150)
  })

  it('several folders dropped in one go all upload, each into its own folder', async () => {
    folderServer()
    render(DriveBrowser, { props })
    const { data, end } = folderDrop({
      One: { 'a.txt': 'a' },
      Two: { sub: { 'b.txt': 'b' } },
      Three: { 'c.txt': 'c' },
    })
    dropOn(page.getByTestId('drive-dropzone').element(), data, end)
    await expect
      .poll(() => sent().map((s) => s.replace(/^d\d-/, '')))
      .toEqual(expect.arrayContaining(['One:a.txt', 'sub:b.txt', 'Three:c.txt']))
    expect(api.createFolder.mock.calls.filter(([p]) => p === 'f0').map(([, n]) => n)).toEqual([
      'One',
      'Two',
      'Three',
    ])
  })

  it('Add folder in the tray picks the next folder while the first uploads; the menu says several can be dropped', async () => {
    folderServer()
    const pending = heldServer()
    const clicked: string[] = []
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement,
    ) {
      clicked.push(this.dataset.testid!)
    })
    render(DriveBrowser, { props })
    const pick = (rel: string) => {
      const f = new File(['z'], rel.split('/').pop()!)
      Object.defineProperty(f, 'webkitRelativePath', { value: rel })
      choose('drive-upload-folder-input', [f])
    }
    pick('One/a.txt')
    await expect.poll(() => pending.length).toBe(1)
    await page.getByRole('button', { name: 'Add another folder' }).click()
    expect(clicked).toEqual(['drive-upload-folder-input'])
    pick('Two/b.txt')
    await expect.poll(() => pending.map((p) => p.file.name)).toEqual(['a.txt', 'b.txt'])
    await page.getByTestId('drive-upload-more').click()
    await expect
      .element(page.getByRole('menuitem', { name: 'Folder…' }))
      .toHaveAccessibleDescription('Several at once: drag them into Drive together')
  })

  it('Cancel all ends a drop still being read: the tray shows it, and nothing uploads', async () => {
    folderServer()
    render(DriveBrowser, { props })
    const never = {
      name: 'Huge',
      isFile: false,
      isDirectory: true,
      createReader: () => ({ readEntries: () => {} }),
    }
    const data = {
      types: ['Files'],
      items: [{ kind: 'file', webkitGetAsEntry: () => never, getAsFile: () => null }],
    } as unknown as DataTransfer
    dropOn(page.getByTestId('drive-dropzone').element(), data, () => {})
    await expect
      .element(page.getByTestId('drive-upload-summary'))
      .toHaveTextContent('Preparing folders…')
    await page.getByTestId('drive-upload-cancel-all').click()
    await expect.element(page.getByTestId('drive-upload-tray')).not.toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
    expect(page.getByTestId('drive-error').elements()).toHaveLength(0)
  })

  it('a folder dropped onto a folder row goes inside that folder', async () => {
    folderServer()
    const sub = { ...existing, type: 'folder' as const, id: 'f9', name: 'Inbox' }
    render(DriveBrowser, { props: { ...props, items: [sub] } })
    const { data, end } = folderDrop({ Pics: { 'x.png': 'x' } })
    const row =
      page.getByTestId('drive-row').element().querySelector('[data-drop-folder]') ??
      page.getByTestId('drive-row').element()
    dropOn(row, data, end)
    await expect.poll(() => sent()).toEqual(['d1-Pics:x.png'])
    expect(api.createFolder.mock.calls).toEqual([['f9', 'Pics']])
  })

  it('a folder dropped onto a breadcrumb goes into that ancestor folder', async () => {
    folderServer()
    render(DriveBrowser, {
      props: {
        ...props,
        folderId: 'f1',
        path: [
          { id: 'f0', name: 'Top' },
          { id: 'f1', name: 'Sub' },
        ],
      },
    })
    const { data, end } = folderDrop({ Pics: { 'x.png': 'x' } })
    dropOn(page.getByTestId('drive-path').getByText('Top').element(), data, end)
    await expect.poll(() => sent()).toEqual(['d1-Pics:x.png'])
    expect(api.createFolder.mock.calls).toEqual([['f0', 'Pics']])
  })

  it('a folder chosen in the picker uploads every file into its recreated folders', async () => {
    folderServer()
    render(DriveBrowser, { props })
    const picked = ['Trip/a.jpg', 'Trip/day 1/b.jpg'].map((rel) => {
      const f = new File(['z'], rel.split('/').pop()!)
      Object.defineProperty(f, 'webkitRelativePath', { value: rel })
      return f
    })
    choose('drive-upload-folder-input', picked)
    await expect.poll(() => sent()).toEqual(['d1-Trip:a.jpg', 'd2-day 1:b.jpg'])
  })
})
