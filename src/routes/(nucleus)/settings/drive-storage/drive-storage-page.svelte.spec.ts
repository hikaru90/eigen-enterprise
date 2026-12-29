import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import DriveStoragePage from './+page.svelte'

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => undefined }) }))
vi.mock('$app/navigation', () => ({ invalidateAll: async () => undefined }))

const S3 = { bucket: 'own-bucket', region: 'fsn1', endpoint: null, prefix: '', pathStyle: false, accessKeyId: 'AK', hasSecret: true, updatedBy: null, updatedAt: '2026-12-29T10:00:00.000Z' }
const copy = { state: 'idle', total: 0, copied: 0, skipped: 0, failed: 0, error: null, startedAt: null, finishedAt: null }
const props = (hosted: boolean, s3: typeof S3 | null) =>
  ({ data: { storage: { backend: s3 ? 's3' : 'local', hosted, s3, copy } }, form: null }) as never

describe('Settings → Drive storage says where the files really are', () => {
  it('on a company with its own disk: this server', async () => {
    const { container } = render(DriveStoragePage, props(false, null))
    await expect.element(page.getByTestId('drive-storage-backend')).toHaveTextContent('this server')
    expect(container.textContent).not.toContain('hosting')
  })

  it('on a company whose hosting keeps the files: the hosting, and never this server’s disk', async () => {
    const { container } = render(DriveStoragePage, props(true, null))
    await expect.element(page.getByTestId('drive-storage-backend')).toHaveTextContent('hosting')
    expect(container.textContent).not.toContain('this server')
  })

  it('offers the copy only where there is a disk to copy from', async () => {
    const { rerender } = render(DriveStoragePage, props(false, S3))
    await expect.element(page.getByTestId('drive-storage-copy-start')).toBeVisible()
    await rerender(props(true, S3))
    await expect.element(page.getByTestId('drive-storage-earlier')).toBeVisible()
    await expect.element(page.getByTestId('drive-storage-copy')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('drive-storage-backend')).toHaveTextContent('own-bucket')
  })
})
