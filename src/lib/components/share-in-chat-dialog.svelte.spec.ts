import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import ShareInChatDialog, { type ShareInChatApi } from './share-in-chat-dialog.svelte'

/** Wish 80e2808a: share a Drive file as a link in a chat. */

function fakeApi(results: Array<Awaited<ReturnType<ShareInChatApi['share']>>>) {
  const share = vi.fn<ShareInChatApi['share']>()
  for (const r of results) share.mockResolvedValueOnce(r)
  const api: ShareInChatApi = {
    conversations: async () => [
      { id: 'c1', title: 'general', kind: 'channel' },
      { id: 'c2', title: 'Carl Member', kind: 'dm' },
    ],
    files: async () => [{ id: 'f9', name: 'Plan.pdf', pathLabel: 'My drive' }],
    share,
  }
  return { api, share }
}

describe('share in chat dialog', () => {
  it('from Drive: picks a chat, posts the link with the text', async () => {
    const { api, share } = fakeApi([{ posted: true }])
    const onclose = vi.fn()
    const onposted = vi.fn()
    render(ShareInChatDialog, { file: { id: 'f1', name: 'Plan.pdf' }, api, onclose, onposted })
    await expect.element(page.getByText('Share “Plan.pdf” in a chat')).toBeInTheDocument()
    await expect.element(page.getByRole('option', { name: 'Carl Member' })).toBeInTheDocument()
    await page.getByTestId('share-in-chat-conversation').selectOptions('c2')
    await page.getByTestId('share-in-chat-text').fill('Have a look')
    await page.getByTestId('share-in-chat-post').click()
    await expect.poll(() => onposted.mock.calls.length).toBe(1)
    expect(share).toHaveBeenCalledWith({ conversationId: 'c2', fileId: 'f1', text: 'Have a look', shareWithMissing: undefined })
    expect(onclose).toHaveBeenCalled()
  })

  it('from a chat: picks the file; when someone cannot open it, offers to share it with them', async () => {
    const { api, share } = fakeApi([{ posted: false, missing: [{ id: 'carl', name: 'Carl Member' }] }, { posted: true }])
    render(ShareInChatDialog, { conversationId: 'c2', api, onclose: () => {} })
    await expect.element(page.getByTestId('share-in-chat-post')).toBeDisabled()
    await page.getByTestId('share-in-chat-file').click()
    await page.getByTestId('share-in-chat-post').click()
    await expect.element(page.getByTestId('share-in-chat-missing')).toHaveTextContent('Carl Member can’t open “Plan.pdf”')
    await page.getByTestId('share-in-chat-share-and-post').click()
    await expect.poll(() => share.mock.calls.length).toBe(2)
    expect(share.mock.calls[1]![0]).toEqual({ conversationId: 'c2', fileId: 'f9', text: '', shareWithMissing: true })
  })
})
