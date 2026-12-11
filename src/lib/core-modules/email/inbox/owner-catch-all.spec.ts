import { describe, expect, it } from 'vitest'
import { ingestReceived, parseReceipt, type IngestDeps } from './ingest'
import { PLAIN } from './mime-fixtures'
import { fakeRawMailSource } from './raw-source'
import { BUCKET, received } from './receipt-fixtures'
import { receivingRecipients } from './receiving-addresses'
import {
  assignPersonalMailbox,
  createSharedMailbox,
  deleteMailbox,
  getMessage,
  mailboxAdmin,
  readableMailboxes,
  setCatchAll,
  setMailboxDisabled,
  setMailboxOwner,
} from './service'
import { fixture, message } from './test-fixtures'

describe('a mailbox with one owner (hello@, info@ — no group)', () => {
  it('is created for one member, read only by them, and audited with the member', async () => {
    const { deps, store, events } = fixture()
    const box = await createSharedMailbox(deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    expect(box).toMatchObject({ address: 'hello@example.com', kind: 'shared', ownerUserId: 'ana', groupId: null })
    expect(events.at(-1)).toEqual({
      type: 'email.mailbox_assigned',
      principalId: 'olga',
      payload: { mailboxId: box.id, address: 'hello@example.com', kind: 'shared', memberId: 'ana' },
    })
    const m = message(box.id)
    await store.insertMessage(m)
    expect(await getMessage(deps, 'ana', m.id)).toMatchObject({ id: m.id })
    for (const who of ['olga', 'adam', 'sam', 'ben']) {
      await expect(getMessage(deps, who, m.id)).rejects.toMatchObject({ code: 'not_found' })
    }
  })

  it('sits next to the owner’s personal mailbox in their list', async () => {
    const { deps } = fixture()
    await assignPersonalMailbox(deps, 'olga', { memberId: 'ana', localPart: 'ana', domainId: 'd-1' })
    await createSharedMailbox(deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    expect((await readableMailboxes(deps, 'ana')).map((b) => b.address)).toEqual(['ana@example.com', 'hello@example.com'])
    expect(await readableMailboxes(deps, 'ben')).toEqual([])
  })

  it('needs exactly one of a member or a group, and an existing member', async () => {
    const { deps } = fixture()
    await expect(createSharedMailbox(deps, 'olga', { localPart: 'x', domainId: 'd-1' })).rejects.toMatchObject({
      code: 'invalid',
      message: 'Pick one person or one group to read this address.',
    })
    await expect(createSharedMailbox(deps, 'olga', { ownerId: 'ana', groupId: 'g-sales', localPart: 'x', domainId: 'd-1' })).rejects.toMatchObject({
      code: 'invalid',
      message: 'Pick one person or one group to read this address.',
    })
    await expect(createSharedMailbox(deps, 'olga', { ownerId: 'zed', localPart: 'x', domainId: 'd-1' })).rejects.toMatchObject({
      code: 'not_found',
      message: 'No such member.',
    })
    await expect(createSharedMailbox(deps, 'ana', { ownerId: 'ana', localPart: 'x', domainId: 'd-1' })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('the admin view names the owner as holder and gives their id', async () => {
    const { deps } = fixture()
    const box = await createSharedMailbox(deps, 'olga', { ownerId: 'ben', localPart: 'hello', domainId: 'd-1' })
    const view = await mailboxAdmin(deps, 'adam')
    expect(view.mailboxes).toEqual([
      expect.objectContaining({ id: box.id, kind: 'shared', holder: 'Ben Ode', ownerId: 'ben', groupId: null }),
    ])
    // Owning hello@ is not a personal mailbox: Ben can still be given one.
    expect(view.members.find((m) => m.id === 'ben')).toMatchObject({ mailbox: null })
  })
})

describe('changing who owns a shared mailbox', () => {
  it('moves the mailbox to another member; the old owner reads nothing more', async () => {
    const { deps, store, events } = fixture()
    const box = await createSharedMailbox(deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    const m = message(box.id)
    await store.insertMessage(m)
    const moved = await setMailboxOwner(deps, 'adam', { mailboxId: box.id, memberId: 'ben' })
    expect(moved).toMatchObject({ ownerUserId: 'ben', groupId: null })
    expect(await getMessage(deps, 'ben', m.id)).toMatchObject({ id: m.id })
    await expect(getMessage(deps, 'ana', m.id)).rejects.toMatchObject({ code: 'not_found' })
    expect(events.at(-1)).toEqual({
      type: 'email.mailbox_owner_changed',
      principalId: 'adam',
      payload: { mailboxId: box.id, from: { memberId: 'ana' }, to: { memberId: 'ben' } },
    })
  })

  it('turns a group mailbox into one with one owner', async () => {
    const { deps } = fixture()
    const box = await createSharedMailbox(deps, 'olga', { groupId: 'g-sales', localPart: 'info', domainId: 'd-1' })
    expect(await setMailboxOwner(deps, 'olga', { mailboxId: box.id, memberId: 'ben' })).toMatchObject({ ownerUserId: 'ben', groupId: null })
    expect((await readableMailboxes(deps, 'sam')).map((b) => b.address)).toEqual([])
  })

  it('refuses a personal mailbox, an unknown member, and non-admins', async () => {
    const { deps } = fixture()
    const ana = await assignPersonalMailbox(deps, 'olga', { memberId: 'ana', localPart: 'ana', domainId: 'd-1' })
    await expect(setMailboxOwner(deps, 'olga', { mailboxId: ana.id, memberId: 'ben' })).rejects.toMatchObject({
      code: 'invalid',
      message: 'ana@example.com is Ana Lind’s own mailbox. Only shared addresses change owner.',
    })
    const box = await createSharedMailbox(deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    await expect(setMailboxOwner(deps, 'olga', { mailboxId: box.id, memberId: 'zed' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(setMailboxOwner(deps, 'ana', { mailboxId: box.id, memberId: 'ben' })).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('a domain’s catch-all', () => {
  it('is off by default; an admin picks a mailbox, can switch it off again; audited', async () => {
    const { deps, events } = fixture()
    const box = await createSharedMailbox(deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    expect((await mailboxAdmin(deps, 'olga')).catchAlls).toEqual([])
    await setCatchAll(deps, 'adam', { domainId: 'd-1', mailboxId: box.id })
    expect((await mailboxAdmin(deps, 'olga')).catchAlls).toEqual([{ domainId: 'd-1', mailboxId: box.id }])
    expect(events.at(-1)).toEqual({ type: 'email.catch_all_set', principalId: 'adam', payload: { domainId: 'd-1', mailboxId: box.id } })
    await setCatchAll(deps, 'adam', { domainId: 'd-1', mailboxId: null })
    expect((await mailboxAdmin(deps, 'olga')).catchAlls).toEqual([])
    expect(events.at(-1)).toEqual({ type: 'email.catch_all_set', principalId: 'adam', payload: { domainId: 'd-1', mailboxId: null } })
  })

  it('needs a verified domain, an existing mailbox, and an admin', async () => {
    const { deps } = fixture()
    const box = await createSharedMailbox(deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    await expect(setCatchAll(deps, 'olga', { domainId: 'd-pending', mailboxId: box.id })).rejects.toMatchObject({ code: 'invalid' })
    await expect(setCatchAll(deps, 'olga', { domainId: 'd-1', mailboxId: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(setCatchAll(deps, 'ana', { domainId: 'd-1', mailboxId: box.id })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('goes away with its mailbox', async () => {
    const { deps } = fixture()
    const box = await createSharedMailbox(deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    await setCatchAll(deps, 'olga', { domainId: 'd-1', mailboxId: box.id })
    await deleteMailbox(deps, 'olga', { mailboxId: box.id })
    expect((await mailboxAdmin(deps, 'olga')).catchAlls).toEqual([])
  })

  it('makes the whole domain an SES recipient while its mailbox is on', async () => {
    const f = fixture()
    const box = await createSharedMailbox(f.deps, 'olga', { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })
    await setCatchAll(f.deps, 'olga', { domainId: 'd-1', mailboxId: box.id })
    expect(await receivingRecipients(f.store, ['d-1'])).toEqual(['example.com', 'hello@example.com'])
    expect(await receivingRecipients(f.store, ['d-2'])).toEqual([])
    await setMailboxDisabled(f.deps, 'olga', { mailboxId: box.id, disabled: true })
    expect(await receivingRecipients(f.store, ['d-1'])).toEqual([])
  })

  it('receives mail to unknown addresses on its domain — never mail a mailbox already got', async () => {
    const f = fixture()
    const ana = await assignPersonalMailbox(f.deps, 'olga', { memberId: 'ana', localPart: 'ana.lind', domainId: 'd-1' })
    const ben = await assignPersonalMailbox(f.deps, 'olga', { memberId: 'ben', localPart: 'ben', domainId: 'd-1' })
    const hello = await createSharedMailbox(f.deps, 'olga', { ownerId: 'sam', localPart: 'hello', domainId: 'd-1' })
    const raw = fakeRawMailSource()
    raw.objects.set(`${BUCKET}/ses-msg-1`, Buffer.from(PLAIN))
    const deps: IngestDeps = { store: f.store, raw, log: () => {}, received: async () => {} }
    const ingest = async (recipients: string[]) => {
      const parsed = parseReceipt(received({ recipients }))
      if (parsed.kind !== 'received') throw new Error('not a Received notification')
      return ingestReceived(deps, parsed.notification, BUCKET)
    }
    const boxesOf = () => [...f.store.messages.values()].map((m) => m.mailboxId).sort()

    // Off: unknown addresses are skipped.
    expect(await ingest(['typo@example.com'])).toEqual({ stored: 0, duplicates: 0, skipped: 1 })

    await setCatchAll(f.deps, 'olga', { domainId: 'd-1', mailboxId: hello.id })
    await setMailboxDisabled(f.deps, 'olga', { mailboxId: ben.id, disabled: true })
    expect(await ingest(['ana.lind@example.com', 'typo@example.com', 'ben@example.com', 'x@elsewhere.example'])).toEqual({
      stored: 2,
      duplicates: 0,
      skipped: 2,
    })
    expect(boxesOf()).toEqual([ana.id, hello.id].sort())
  })
})
