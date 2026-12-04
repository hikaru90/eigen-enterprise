import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import FileLinkCard from './file-link-card.svelte'

const file = { fileId: 'f1', name: 'Plan.pdf', mime: 'application/pdf', size: 3, image: false, link: true }

describe('file-link-card.svelte (a Drive file shared as a link, 80e2808a)', () => {
  it('a reader who may open it gets an in-app link card with the name and type', async () => {
    render(FileLinkCard, {
      file,
      messageId: 'm1',
      authorName: 'Bea',
      href: '/drive/file/f1?from=%2Fmessages',
      loadAccess: async () => ({ fileId: 'f1', canOpen: true, membersWithoutAccess: [] }),
      share: vi.fn(),
    })
    const card = page.getByTestId('file-link-card')
    await expect.element(card).toHaveAttribute('data-can-open', 'true')
    await expect.element(page.getByRole('link', { name: /Plan\.pdf/ })).toHaveAttribute('href', '/drive/file/f1?from=%2Fmessages')
    await expect.element(card).toHaveAttribute('data-kind', 'pdf')
  })

  it('a reader who may not open it sees that clearly, and whom to ask; no link', async () => {
    render(FileLinkCard, {
      file,
      messageId: 'm1',
      authorName: 'Bea',
      href: '/drive/file/f1',
      loadAccess: async () => ({ fileId: 'f1', canOpen: false, membersWithoutAccess: [] }),
      share: vi.fn(),
    })
    await expect.element(page.getByTestId('file-link-no-access')).toHaveTextContent('You can’t open this file. Ask Bea to share it with you in the Drive.')
    await expect.element(page.getByTestId('file-link-card')).toHaveAttribute('data-can-open', 'false')
    expect(page.getByRole('link').elements()).toHaveLength(0)
  })

  it('the sharer is offered to share it with the members who cannot open it — only on their click', async () => {
    let without = [{ id: 'carl', name: 'Carl' }]
    const loadAccess = vi.fn(async () => ({ fileId: 'f1', canOpen: true, membersWithoutAccess: without }))
    const share = vi.fn(async () => {
      without = []
    })
    render(FileLinkCard, { file, messageId: 'm1', authorName: 'Bea', href: '/drive/file/f1', loadAccess, share })
    await expect.element(page.getByTestId('file-link-others')).toHaveTextContent('Carl can’t open this file.')
    expect(share).not.toHaveBeenCalled()
    await page.getByRole('button', { name: 'Share it with them (can view)' }).click()
    expect(share).toHaveBeenCalledWith('f1', ['carl'])
    await expect.element(page.getByTestId('file-link-shared')).toBeVisible()
    expect(loadAccess).toHaveBeenCalledTimes(2)
  })
})
