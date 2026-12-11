import { bindTestPageActions, bindTestPageHost } from 'eigen-sdk/official/test-kernel'
import { beforeEach, describe, expect, it, vi } from 'vitest'
// Error reports and refusals are the page host's (seam.ts): the test kernel's stand-ins.
bindTestPageHost()
bindTestPageActions()

const { holder } = vi.hoisted(() => ({ holder: { drive: null as unknown } }))

vi.mock('../../../../seam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../seam')>()
  return { ...actual, driveService: async () => holder.drive }
})

const { GET } = await import('./+server')

const event = (q = '', user: { id: string } | null = { id: 'u1' }) =>
  ({
    locals: { user },
    url: new URL(`https://ee.test/api/messages/drive-files${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    request: new Request('https://ee.test/api/messages/drive-files'),
  }) as never

const item = (type: 'file' | 'folder', id: string, name: string, at: string, opts: { parentId?: string | null; archivedAt?: Date | null } = {}) => ({
  type,
  id,
  name,
  parentId: opts.parentId ?? null,
  ownerId: 'u1',
  updatedAt: new Date(at),
  trashedAt: null,
  archivedAt: opts.archivedAt ?? null,
  archivedBy: null,
  mime: type === 'file' ? 'application/pdf' : undefined,
})

describe('GET /api/messages/drive-files (the composer’s “share a Drive file as a link”, 80e2808a)', () => {
  beforeEach(() => {
    holder.drive = null
  })

  it('needs a signed-in person', async () => {
    expect((await GET(event('', null))).status).toBe(401)
  })

  it('without a query: the newest files of My Drive and Shared with me, files only', async () => {
    holder.drive = {
      listFolder: async () => ({ root: { label: 'My Drive' }, path: [], items: [item('folder', 'd1', 'Docs', '2026-11-01'), item('file', 'f1', 'Old.pdf', '2026-11-01')] }),
      sharedWithMe: async () => [item('file', 'f2', 'New.pdf', '2026-11-20')],
    }
    const body = (await (await GET(event())).json()) as { files: Array<{ id: string; pathLabel: string; mime: string; href: string }> }
    expect(body.files).toEqual([
      { id: 'f2', name: 'New.pdf', mime: 'application/pdf', pathLabel: 'Shared with me', href: '/drive/file/f2' },
      { id: 'f1', name: 'Old.pdf', mime: 'application/pdf', pathLabel: 'My Drive', href: '/drive/file/f1' },
    ])
  })

  it('with a query: matching files, archived ones last', async () => {
    holder.drive = {
      search: async () => [item('file', 'a', 'Plan old', '2026-11-01', { archivedAt: new Date() }), item('folder', 'd', 'Plans', '2026-11-01'), item('file', 'b', 'Plan', '2026-11-02')],
    }
    const body = (await (await GET(event('plan'))).json()) as { files: Array<{ id: string }> }
    expect(body.files.map((f) => f.id)).toEqual(['b', 'a'])
  })
})
