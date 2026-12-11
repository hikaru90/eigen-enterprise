import { bindTestPageActions, bindTestPageHost } from 'eigen-sdk/official/test-kernel'
import { describe, expect, it, vi } from 'vitest'
// Error reports and refusals are the page host's (seam.ts): the test kernel's stand-ins.
bindTestPageHost()
bindTestPageActions()

const { holder } = vi.hoisted(() => ({ holder: { drive: null as unknown } }))
vi.mock('../../../../../seam', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../seam')>()),
  driveService: async () => holder.drive,
}))

const { PUT } = await import('./+server')
const { DriveError } = await import('../../../../../service')

const SHA = 'a'.repeat(64)
const put = (body: unknown) =>
  PUT({
    locals: { user: { id: 'alice' } },
    params: { id: 'h-1' },
    url: new URL('http://localhost/api/drive/artifacts/h-1'),
    request: new Request('http://localhost/api/drive/artifacts/h-1', { method: 'PUT', body: JSON.stringify(body) }),
  } as never)

describe('PUT /api/drive/artifacts/[id]: a filled-in page becomes a new version', () => {
  it('writes the page as the signed-in person, on top of the version they opened', async () => {
    const writeHtml = vi.fn(async () => ({ file: { id: 'h-1' }, revision: { id: 'r-1', sha256: 'b'.repeat(64) } }))
    holder.drive = { writeHtml }
    const res = await put({ content: '<p>filled</p>', baseSha256: SHA })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ revision: { id: 'r-1' } })
    expect(writeHtml).toHaveBeenCalledWith({ kind: 'user', userId: 'alice' }, 'h-1', '<p>filled</p>', { baseSha256: SHA })
  })

  it('refuses a save without the version it started from, or with an empty page', async () => {
    const writeHtml = vi.fn()
    holder.drive = { writeHtml }
    expect((await put({ content: '<p>filled</p>' })).status).toBe(400)
    expect((await put({ content: '', baseSha256: SHA })).status).toBe(400)
    expect(writeHtml).not.toHaveBeenCalled()
  })

  it('answers conflict when someone saved in between', async () => {
    holder.drive = { writeHtml: vi.fn(async () => Promise.reject(new DriveError('conflict', 'changed'))) }
    const res = await put({ content: '<p>filled</p>', baseSha256: SHA })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'conflict' })
  })
})
