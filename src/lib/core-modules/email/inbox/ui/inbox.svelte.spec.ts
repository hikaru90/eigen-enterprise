import type { ComposeDraft } from '../send'
import type { MessageListItem, ReaderView } from '../view'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import ComposeForm from './compose-form.svelte'
import FolderNav from './folder-nav.svelte'
import MailReader from './mail-reader.svelte'
import MessageList from './message-list.svelte'

const zero = { total: 0, unread: 0 }
const folders = [
  { folder: 'inbox' as const, label: 'Inbox', total: 3, unread: 2 },
  { folder: 'sent' as const, label: 'Sent', total: 4, unread: 4 },
  { folder: 'spam' as const, label: 'Spam', ...zero },
  { folder: 'trash' as const, label: 'Trash', ...zero },
  { folder: 'archive' as const, label: 'Archive', ...zero },
]

const item = (over: Partial<MessageListItem> = {}): MessageListItem => ({
  id: 'm1',
  from: { name: 'Mara Voss', address: 'mara@sender.example' },
  subject: 'Quarterly numbers',
  snippet: 'Hi Ana, here are the numbers',
  receivedAt: '2026-11-12T08:00:00.000Z',
  unread: true,
  starred: false,
  hasAttachments: false,
  labelIds: [],
  needsAction: false,
  ...over,
})

const labels = [
  { id: 'l1', name: 'Clients', color: 'slate' as const },
  { id: 'l2', name: 'Invoices', color: 'coral' as const },
]

const reader = (over: Partial<ReaderView> = {}): ReaderView => ({
  id: 'm1',
  folder: 'inbox',
  subject: 'Quarterly numbers',
  unread: false,
  starred: false,
  remoteImagesBlocked: false,
  imagesShown: false,
  messages: [
    {
      id: 'm1',
      folder: 'inbox',
      from: { name: 'Mara Voss', address: 'mara@sender.example' },
      to: [{ name: null, address: 'ana@example.com' }],
      cc: [],
      bcc: [],
      subject: 'Quarterly numbers',
      snippet: 'Hi Ana, here are the numbers.',
      receivedAt: '2026-11-12T08:00:00.000Z',
      unread: false,
      starred: false,
      body: { kind: 'text', text: 'Hi Ana,\n\nhere are the numbers.' },
      attachments: [],
      notes: null,
      preparedReply: null,
    },
  ],
  ...over,
})

const navProps = (over: Record<string, unknown> = {}) => ({
  folders,
  current: { kind: 'folder', folder: 'inbox' } as const,
  href: (f: string) => `/m/email/inbox?folder=${f}`,
  starredHref: '/m/email/inbox?view=starred',
  draftsHref: '/m/email/inbox?view=drafts',
  draftCount: 0,
  labels,
  labelHref: (id: string) => `/m/email/inbox?label=${id}`,
  mailboxId: 'b1',
  submit: () => {},
  ...over,
})

describe('folder-nav.svelte', () => {
  it('lists the folders with unread counts (never for Sent) and marks the current one', async () => {
    render(FolderNav, navProps())
    const nav = page.getByRole('navigation', { name: 'Folders' })
    await expect.element(nav.getByRole('link', { name: /Inbox/ })).toHaveAttribute('aria-current', 'page')
    await expect.element(page.getByTestId('inbox-folder-inbox-unread')).toHaveTextContent('2 unread')
    await expect.element(nav.getByRole('link', { name: 'Sent', exact: true })).toHaveAttribute('href', '/m/email/inbox?folder=sent')
    await expect.element(page.getByTestId('inbox-folder-sent-unread')).not.toBeInTheDocument()
    await expect.element(nav.getByRole('link', { name: 'Spam' })).not.toHaveAttribute('aria-current')
  })

  it('has Starred right under the Inbox, and the labels below the folders', async () => {
    render(FolderNav, navProps({ current: { kind: 'label', labelId: 'l2' } }))
    const nav = page.getByRole('navigation', { name: 'Folders' })
    await expect.element(nav.getByRole('link', { name: 'Starred' })).toHaveAttribute('href', '/m/email/inbox?view=starred')
    const labelNav = page.getByRole('navigation', { name: 'Labels' })
    await expect.element(labelNav.getByRole('link', { name: 'Clients' })).toHaveAttribute('href', '/m/email/inbox?label=l1')
    await expect.element(labelNav.getByRole('link', { name: 'Invoices' })).toHaveAttribute('aria-current', 'page')
    await expect.element(nav.getByRole('link', { name: /Inbox/ })).not.toHaveAttribute('aria-current')
  })

  it('makes a new label with a name and a colour', async () => {
    render(FolderNav, navProps({ labels: [] }))
    await expect.element(page.getByText('No labels yet.')).toBeVisible()
    await page.getByRole('button', { name: 'New label' }).click()
    await expect.element(page.getByLabelText('Label name')).toBeVisible()
    await expect.element(page.getByRole('radio', { name: 'Coral' })).toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Create label' })).toBeVisible()
  })
})

describe('message-list.svelte', () => {
  it('shows sender, subject, snippet, unread and star markers', async () => {
    render(MessageList, {
      messages: [item(), item({ id: 'm2', unread: false, starred: true, from: { name: null, address: 'jo@x.example' }, subject: '' })],
      selectedId: 'm2',
      label: 'Mail in Inbox',
      empty: 'No mail.',
      href: (id: string) => `/m/email/inbox?m=${id}`,
      onopen: () => {},
    })
    const list = page.getByRole('list', { name: 'Mail in Inbox' })
    await expect.element(list.getByRole('link', { name: /Unread\. Mara Voss.*Quarterly numbers.*Hi Ana/ })).toBeVisible()
    const second = page.getByTestId('inbox-item-m2')
    await expect.element(second).toHaveTextContent(/Starred\./)
    await expect.element(second).toHaveTextContent('jo@x.example')
    await expect.element(second).toHaveTextContent('(no subject)')
    await expect.element(second).toHaveAttribute('aria-current', 'true')
    await expect.element(second).toHaveAttribute('href', '/m/email/inbox?m=m2')
  })

  it('marks mail with attachments and shows its labels', async () => {
    render(MessageList, {
      messages: [item({ hasAttachments: true, labelIds: ['l2', 'gone'] })],
      labels,
      selectedId: null,
      label: 'Mail',
      empty: 'No mail.',
      href: () => '#m1',
      onopen: () => {},
    })
    const row = page.getByTestId('inbox-item-m1')
    await expect.element(row).toHaveTextContent(/Has attachments\./)
    await expect.element(row.getByTestId('inbox-item-label')).toHaveTextContent('Invoices')
  })

  it('opening a mail goes through the page’s handler', async () => {
    const onopen = vi.fn((_: MessageListItem, e: MouseEvent) => e.preventDefault())
    render(MessageList, { messages: [item()], selectedId: null, label: 'Mail', empty: 'No mail.', href: () => '#m1', onopen })
    await page.getByTestId('inbox-item-m1').click()
    expect(onopen).toHaveBeenCalledTimes(1)
    expect(onopen.mock.calls[0]![0].id).toBe('m1')
  })

  it('says when a folder is empty', async () => {
    render(MessageList, { messages: [], selectedId: null, label: 'Mail', empty: 'Nothing in Spam.', href: () => '', onopen: () => {} })
    await expect.element(page.getByText('Nothing in Spam.')).toBeVisible()
  })

  it('has a checkbox per mail when the page selects, marking the selected rows (wish 98d36704)', async () => {
    const ontoggle = vi.fn()
    render(MessageList, {
      messages: [item(), item({ id: 'm2', subject: 'Invoice' })],
      selectedId: null,
      label: 'Mail',
      empty: 'No mail.',
      href: (id: string) => `#${id}`,
      onopen: () => {},
      selected: ['m2'],
      ontoggle,
    })
    await expect.element(page.getByRole('checkbox', { name: 'Select mail: Invoice' })).toBeChecked()
    await expect.element(page.getByRole('checkbox', { name: 'Select mail: Quarterly numbers' })).not.toBeChecked()
    await page.getByRole('checkbox', { name: 'Select mail: Quarterly numbers' }).click()
    expect(ontoggle).toHaveBeenCalledTimes(1)
    expect(ontoggle.mock.calls[0]![0].id).toBe('m1')
    expect(ontoggle.mock.calls[0]![1]).toBe(false)
  })

  it('says when shift was held on a checkbox, so the page can pick a range; the next plain click does not', async () => {
    const ontoggle = vi.fn()
    render(MessageList, {
      messages: [item(), item({ id: 'm2', subject: 'Invoice' })],
      selectedId: null,
      label: 'Mail',
      empty: 'No mail.',
      href: (id: string) => `#${id}`,
      onopen: () => {},
      selected: [],
      ontoggle,
    })
    await page.getByRole('checkbox', { name: 'Select mail: Invoice' }).click({ modifiers: ['Shift'] })
    await page.getByRole('checkbox', { name: 'Select mail: Quarterly numbers' }).click()
    expect(ontoggle.mock.calls.map(([msg, extend]) => [msg.id, extend])).toEqual([['m2', true], ['m1', false]])
  })

  it('has no checkboxes without a selection handler', async () => {
    render(MessageList, { messages: [item()], selectedId: null, label: 'Mail', empty: 'No mail.', href: () => '#m1', onopen: () => {} })
    await expect.element(page.getByTestId('inbox-item-m1')).toBeVisible()
    expect(page.getByRole('checkbox').elements()).toHaveLength(0)
  })
})

describe('mail-reader.svelte', () => {
  const base = { backHref: '/m/email/inbox', imagesHref: '/m/email/inbox?m=m1&images=1', draftHref: (id: string) => `/m/email/inbox?draft=${id}`, submit: () => undefined }

  it('saves the thread as a PDF in the reader’s time zone; a refusal is said in place (wish cd8d6a31)', async () => {
    const answers = [
      new Response('This install has no browser.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
      new Response(new Blob(['%PDF']), { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="x"; filename*=UTF-8''Q3%20n%C3%B6.pdf` } }),
    ]
    const fetched = vi.spyOn(window, 'fetch').mockImplementation(async () => answers.shift()!)
    const names: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download)
    })
    render(MailReader, { reader: reader(), ...base })
    const button = page.getByRole('button', { name: 'Save as PDF' })
    await button.click()
    await expect.element(page.getByTestId('inbox-pdf-error')).toHaveTextContent('This install has no browser.')
    expect(fetched).toHaveBeenCalledWith(`/m/email/inbox/pdf/m1?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`)
    await button.click()
    await vi.waitFor(() => expect(names).toEqual(['Q3 nö.pdf']))
    await expect.element(page.getByTestId('inbox-pdf-error')).not.toBeInTheDocument()
    click.mockRestore()
    fetched.mockRestore()
  })

  it('shows a plain-text mail as text, with the actions an inbox mail has', async () => {
    render(MailReader, { reader: reader(), ...base })
    await expect.element(page.getByRole('heading', { name: 'Quarterly numbers' })).toBeVisible()
    await expect.element(page.getByTestId('inbox-text-body')).toHaveTextContent('here are the numbers.')
    const actions = page.getByRole('group', { name: 'Actions for this mail' })
    for (const name of ['Archive', 'Spam', 'Trash', 'Mark unread', 'Star']) {
      await expect.element(actions.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await expect.element(page.getByRole('button', { name: 'Not spam' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('link', { name: 'Back to list' })).toHaveAttribute('href', '/m/email/inbox')
  })

  it('in Spam it offers "Not spam" (a move back to the inbox)', async () => {
    render(MailReader, { reader: reader({ folder: 'spam', unread: true, starred: true }), ...base })
    const notSpam = page.getByRole('button', { name: 'Not spam' })
    await expect.element(notSpam).toBeVisible()
    const form = notSpam.element().closest('form')!
    expect(form.getAttribute('action')).toBe('?/move')
    expect(new FormData(form).get('folder')).toBe('inbox')
    expect(new FormData(form).get('messageId')).toBe('m1')
    await expect.element(page.getByRole('button', { name: 'Mark read' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Unstar' })).toBeVisible()
  })

  it('renders HTML in a sandboxed iframe without scripts or same-origin, and offers Show images', async () => {
    const r = reader({ remoteImagesBlocked: true })
    r.messages[0]!.body = { kind: 'html', srcdoc: '<!doctype html><p>Hello</p>', remoteImages: true }
    render(MailReader, { reader: r, ...base })
    const frame = page.getByTitle('Mail from Mara Voss').element() as HTMLIFrameElement
    expect(frame.tagName).toBe('IFRAME')
    expect(frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox')
    expect(frame.getAttribute('srcdoc')).toBe('<!doctype html><p>Hello</p>')
    await expect.element(page.getByRole('link', { name: 'Show images' })).toHaveAttribute('href', '/m/email/inbox?m=m1&images=1')
  })

  it('lists attachments as downloads, a blocked one as blocked', async () => {
    const r = reader()
    r.messages[0]!.attachments = [
      { id: 'a1', filename: 'contract.pdf', contentType: 'application/pdf', sizeBytes: 2048, blocked: false, kept: true, href: '/m/email/inbox/attachments/a1' },
      { id: 'a2', filename: 'evil.exe', contentType: 'application/octet-stream', sizeBytes: 10, blocked: true, kept: true, href: '/m/email/inbox/attachments/a2' },
    ]
    render(MailReader, { reader: r, ...base })
    const list = page.getByRole('list', { name: 'Attachments' })
    await expect.element(list.getByRole('link', { name: /contract\.pdf/ })).toHaveAttribute('href', '/m/email/inbox/attachments/a1')
    await expect.element(page.getByTestId('inbox-attachment-blocked-a2')).toHaveTextContent('evil.exe · Blocked: Amazon found a virus')
    await expect.element(list.getByRole('link', { name: /evil\.exe/ })).not.toBeInTheDocument()
  })

  it('shows attachments right under the header, before the body, with a count', async () => {
    const r = reader()
    r.messages[0]!.attachments = [
      { id: 'a1', filename: 'contract.pdf', contentType: 'application/pdf', sizeBytes: 2048, blocked: false, kept: true, href: '/m/email/inbox/attachments/a1' },
      { id: 'a2', filename: 'offer.pdf', contentType: 'application/pdf', sizeBytes: 4096, blocked: false, kept: true, href: '/m/email/inbox/attachments/a2' },
    ]
    render(MailReader, { reader: r, ...base })
    const attachments = page.getByTestId('inbox-attachments').element()
    const body = page.getByTestId('inbox-text-body').element()
    expect(attachments.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const header = attachments.closest('li')!.querySelector('header')!
    expect(header.compareDocumentPosition(attachments) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect.element(page.getByTestId('inbox-attachments-count')).toHaveTextContent('Attachments (2)')
  })

  it('shows a conversation like webmail: newest on top and the opened mail expanded, earlier mails collapsed to sender, snippet and date (wishes 08fd0f57, 3908cf84)', async () => {
    const r = reader()
    const one = r.messages[0]!
    r.id = 'm3'
    r.messages = [
      { ...one, id: 'm3', from: { name: 'Ana Ruiz', address: 'ana@example.com' }, receivedAt: '2026-11-14T08:00:00.000Z', body: { kind: 'text', text: 'Newest words.' } },
      { ...one, id: 'm2', snippet: 'Middle mail, first words', receivedAt: '2026-11-13T08:00:00.000Z', body: { kind: 'text', text: 'Middle body.' } },
      { ...one, id: 'm1', snippet: 'Oldest mail, first words', body: { kind: 'text', text: 'Oldest body.' } },
    ]
    render(MailReader, { reader: r, ...base })
    const thread = page.getByRole('list', { name: 'Mails in this conversation' })
    const ids = [...thread.element().querySelectorAll(':scope > li')].map((li) => li.getAttribute('data-testid'))
    expect(ids).toEqual(['inbox-thread-m3', 'inbox-thread-m2', 'inbox-thread-m1'])
    await expect.element(page.getByTestId('inbox-thread-m3')).toHaveTextContent('Newest words.')
    await expect.element(page.getByTestId('inbox-thread-m2')).toHaveAttribute('data-open', 'false')
    await expect.element(page.getByTestId('inbox-thread-m2')).toHaveTextContent('Middle mail, first words')
    await expect.element(page.getByTestId('inbox-thread-m2')).not.toHaveTextContent('Middle body.')
    await expect.element(page.getByTestId('inbox-thread-expand-m2')).toHaveAttribute('aria-expanded', 'false')
    await page.getByTestId('inbox-thread-expand-m2').click()
    await expect.element(page.getByTestId('inbox-thread-m2')).toHaveTextContent('Middle body.')
    await page.getByTestId('inbox-thread-collapse-m2').click()
    await expect.element(page.getByTestId('inbox-thread-m2')).toHaveAttribute('data-open', 'false')
  })

  it('opens an earlier mail of the conversation expanded when that mail is the opened one', async () => {
    const r = reader()
    r.messages = [{ ...r.messages[0]!, id: 'm2', body: { kind: 'text', text: 'Newer.' } }, { ...r.messages[0]!, body: { kind: 'text', text: 'The opened one.' } }]
    render(MailReader, { reader: r, ...base })
    await expect.element(page.getByTestId('inbox-thread-m1')).toHaveAttribute('data-open', 'true')
    await expect.element(page.getByTestId('inbox-thread-m1')).toHaveTextContent('The opened one.')
  })

  it('shows a thread newest first and an action error', async () => {
    const r = reader()
    r.messages = [{ ...r.messages[0]!, id: 'm0', folder: 'archive', body: { kind: 'empty' } }, r.messages[0]!]
    render(MailReader, { reader: r, ...base, error: 'No such mail.' })
    await expect.element(page.getByRole('alert')).toHaveTextContent('No such mail.')
    const items = page.getByRole('list', { name: 'Mails in this conversation' }).getByRole('listitem').all()
    expect(items).toHaveLength(2)
    await expect.element(page.getByTestId('inbox-thread-m0')).toHaveTextContent('Archive')
    await expect.element(page.getByTestId('inbox-thread-m1')).toHaveAttribute('aria-current', 'true')
  })
})

describe('mail-reader.svelte: reply and forward (S5)', () => {
  const base = { backHref: '/m/email/inbox', imagesHref: '/m/email/inbox?m=m1&images=1', draftHref: (id: string) => `/m/email/inbox?draft=${id}`, submit: () => undefined }

  it('offers Reply, Reply all and Forward of the opened mail when it can send', async () => {
    const compose = { reply: '/m/email/inbox?m=m1&compose=reply', replyAll: '/m/email/inbox?m=m1&compose=replyAll', forward: '/m/email/inbox?m=m1&compose=forward' }
    render(MailReader, { reader: reader(), ...base, compose })
    const actions = page.getByRole('group', { name: 'Actions for this mail' })
    await expect.element(actions.getByRole('link', { name: 'Reply', exact: true })).toHaveAttribute('href', compose.reply)
    await expect.element(actions.getByRole('link', { name: 'Reply all' })).toHaveAttribute('href', compose.replyAll)
    await expect.element(actions.getByRole('link', { name: 'Forward' })).toHaveAttribute('href', compose.forward)
  })

  it('offers none from a disabled mailbox; shows Bcc and unkept attachments of a sent copy', async () => {
    const r = reader({ folder: 'sent' })
    r.messages[0] = {
      ...r.messages[0]!,
      folder: 'sent',
      bcc: [{ name: 'Boss', address: 'boss@x.co' }],
      attachments: [{ id: 's1', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 2048, blocked: false, kept: false, href: '/m/email/inbox/attachments/s1' }],
    }
    render(MailReader, { reader: r, ...base, compose: null })
    await expect.element(page.getByRole('link', { name: 'Reply', exact: true })).not.toBeInTheDocument()
    await expect.element(page.getByTestId('inbox-bcc')).toHaveTextContent('Bcc Boss <boss@x.co>')
    await expect.element(page.getByTestId('inbox-attachment-not-kept-s1')).toHaveTextContent('plan.pdf')
    await expect.element(page.getByRole('link', { name: /plan\.pdf/ })).not.toBeInTheDocument()
  })
})

describe('compose-form.svelte (S5)', () => {
  const draft = (over: Partial<ComposeDraft> = {}): ComposeDraft => ({
    mode: 'new',
    parentId: null,
    fromMailboxId: 'b1',
    fromChoices: [
      { id: 'b1', address: 'ana@example.com', name: 'Ana Lind', signature: null },
      { id: 'b2', address: 'sales@example.com', name: null, signature: null },
    ],
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    body: '',
    quoted: '',
    saved: null,
    forwarded: [],
    notForwarded: [],
    blocked: null,
    ...over,
  })
  const props = {
    submit: () => undefined,
    save: async () => ({ kind: 'failed' as const, error: 'no server in this test', agent: null }),
    discard: async () => null,
    openSaved: () => {},
    close: () => {},
    discardHref: '/m/email/inbox',
    saveSignature: async () => null,
    suggest: async () => [],
  }

  it('new mail: From picker on the mailbox you are in, labelled fields, focus on To, Bcc behind a toggle', async () => {
    render(ComposeForm, { draft: draft(), ...props })
    await expect.element(page.getByRole('heading', { name: 'New mail' })).toBeVisible()
    await expect.element(page.getByLabelText('From')).toHaveValue('b1')
    await expect.element(page.getByLabelText('To', { exact: true })).toHaveFocus()
    await expect.element(page.getByLabelText('Bcc', { exact: true })).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Bcc' }).click()
    await expect.element(page.getByLabelText('Bcc', { exact: true })).toHaveFocus()
    for (const label of ['Cc', 'Subject', 'Message', 'Attach files (up to 25 MB together)']) await expect.element(page.getByLabelText(label, { exact: true })).toBeVisible()
    const form = page.getByTestId('compose').element().querySelector('form')!
    expect(form.getAttribute('action')).toBe('?/send')
    expect(form.getAttribute('enctype')).toBe('multipart/form-data')
    expect(new FormData(form).get('mode')).toBe('new')
    expect(new FormData(form).get('mailboxId')).toBe('b1')
  })

  it('a reply: fixed From, prefilled fields, focus in the text above the quote', async () => {
    render(ComposeForm, {
      draft: draft({ mode: 'reply', parentId: 'p1', fromChoices: [{ id: 'b1', address: 'ana@example.com', name: 'Ana Lind', signature: null }], to: 'mara@sender.example', subject: 'Re: Hi', body: '\n\nOn …, Mara wrote:\n> Hi' }),
      ...props,
    })
    await expect.element(page.getByTestId('compose-from')).toHaveTextContent('Ana Lind <ana@example.com>')
    await expect.element(page.getByTestId('compose-to-chip')).toHaveTextContent('mara@sender.example')
    await expect.element(page.getByLabelText('Subject', { exact: true })).toHaveValue('Re: Hi')
    await expect.element(page.getByLabelText('Message')).toHaveFocus()
    const form = page.getByTestId('compose').element().querySelector('form')!
    expect(new FormData(form).get('parentId')).toBe('p1')
  })

  it('shows the error, keeps what was typed, and the busy state disables Send', async () => {
    const view = render(ComposeForm, { draft: draft(), ...props })
    await page.getByLabelText('To', { exact: true }).fill('typed@x.co')
    await view.rerender({ draft: draft(), ...props, busy: true, error: 'Amazon SES is still in its sandbox.' })
    await expect.element(page.getByRole('alert')).toHaveTextContent('Amazon SES is still in its sandbox.')
    await expect.element(page.getByLabelText('To', { exact: true })).toHaveValue('typed@x.co')
    await expect.element(page.getByRole('button', { name: 'Sending…' })).toBeDisabled()
  })

  it('opens as a compose window: a dialog that grows to a large window, minimises without losing text, closes via Discard', async () => {
    render(ComposeForm, { draft: draft(), ...props })
    const win = page.getByRole('dialog', { name: 'New mail' })
    await expect.element(win).toBeVisible()
    await expect.element(win).toHaveAttribute('data-size', 'normal')
    await page.getByRole('button', { name: 'Expand' }).click()
    await expect.element(win).toHaveAttribute('data-size', 'large')
    await page.getByRole('button', { name: 'Shrink' }).click()
    await expect.element(win).toHaveAttribute('data-size', 'normal')
    await page.getByLabelText('To', { exact: true }).fill('kept@x.co')
    await page.getByRole('button', { name: 'Minimise' }).click()
    await expect.element(win).toHaveAttribute('data-size', 'minimised')
    await expect.element(page.getByLabelText('To', { exact: true })).not.toBeVisible()
    await page.getByRole('button', { name: 'Restore' }).click()
    await expect.element(page.getByTestId('compose-to-chip')).toHaveTextContent('kept@x.co')
    await expect.element(page.getByRole('link', { name: 'Close' })).toHaveAttribute('href', '/m/email/inbox')
  })

  it('a blocked draft says why and Send is off; a forward lists what it carries and what it can’t', async () => {
    render(ComposeForm, {
      draft: draft({
        mode: 'forward',
        blocked: 'ana@example.com is disabled, so no mail can be sent from it.',
        forwarded: [{ filename: 'contract.pdf', sizeBytes: 2048 }],
        notForwarded: [{ filename: 'bad.exe', reason: 'Amazon found a virus in this mail' }],
      }),
      ...props,
    })
    await expect.element(page.getByTestId('compose-blocked')).toHaveTextContent('disabled, so no mail can be sent')
    await expect.element(page.getByRole('button', { name: 'Send' })).toBeDisabled()
    await expect.element(page.getByRole('list', { name: 'Forwarded attachments' })).toHaveTextContent('contract.pdf')
    await expect.element(page.getByTestId('compose-not-forwarded')).toHaveTextContent('bad.exe · not included: Amazon found a virus in this mail')
  })
})
