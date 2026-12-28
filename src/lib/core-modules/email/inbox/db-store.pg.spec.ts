import type { AddressRow, AttachmentRow, MailboxRow } from './store'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { dbInboxStore } from './db-store'
import { dbDraftStore } from './draft-store'
import { message } from './test-fixtures'
import { dbTriageStore } from './triage-store'

/**
 * The DB store against real Postgres (the test DB, :5433). Needs DATABASE_URL
 * with migrations applied (0129, 0131); skipped without it. Each run makes its own
 * domain and users, so parallel runs never see each other's rows.
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('inbox store (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const run = randomUUID().slice(0, 8)
  const domain = `pg-${run}.example`
  const domainId = randomUUID()
  const ana = `pg-ana-${run}`
  const ben = `pg-ben-${run}`
  const cy = `pg-cy-${run}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql) as unknown as AppDatabase
    await sql`insert into mail_domains (id, name, region, dkim_selector, public_key, created_by)
              values (${domainId}, ${domain}, 'eu-central-1', 'ee', 'k', 'pg-spec')`
    for (const id of [ana, ben, cy]) {
      await sql`insert into "user" (id, name, email) values (${id}, ${id}, ${`${id}@home.example`})`
    }
  })

  afterAll(async () => {
    await sql`delete from mailboxes where created_by = ${run}`
    await sql`delete from mail_domains where id = ${domainId}`
    await sql`delete from "user" where id in (${ana}, ${ben}, ${cy})`
    await sql.end()
  })

  const box = (over: Partial<MailboxRow> = {}): MailboxRow => ({
    id: randomUUID(),
    kind: 'personal',
    ownerUserId: ana,
    groupId: null,
    displayName: null,
    disabledAt: null,
    aiTriage: true,
    aiReplies: true,
    aiSpam: true,
    createdBy: run,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  })
  const addr = (mailboxId: string, local: string, primary = true): AddressRow => ({
    address: `${local}@${domain}`,
    mailboxId,
    domainId,
    primary,
    createdBy: run,
    createdAt: new Date(),
  })

  it('replaces the primary address (promoting an alias) and deletes a mailbox with everything in it', async () => {
    const store = dbInboxStore(db)
    const m = box({ ownerUserId: cy })
    await store.insertMailbox(m, addr(m.id, 'cy.typo'))
    await store.insertAddress(addr(m.id, 'cy', false))
    await store.replacePrimary(m.id, addr(m.id, 'cy'))
    const mine = (await store.listAddresses()).filter((a) => a.mailboxId === m.id)
    expect(mine.map((a) => [a.address, a.primary])).toEqual([[`cy@${domain}`, true]])
    const mail = message(m.id, { id: randomUUID(), threadId: randomUUID(), sesMessageId: `del-${run}` })
    await store.insertMessage(mail)
    await store.insertLabel({ id: randomUUID(), mailboxId: m.id, name: 'x', color: 'sky', createdBy: run, createdAt: new Date() })
    await store.deleteMailbox(m.id)
    expect(await store.getMailbox(m.id)).toBeNull()
    expect(await store.getAddress(`cy@${domain}`)).toBeNull()
    expect(await store.getMessage(mail.id)).toBeNull()
    expect(await store.listLabels(m.id)).toEqual([])
  })

  it('keeps one catch-all per domain (replaced, cleared), gone with its mailbox; a shared mailbox can have one owner', async () => {
    const store = dbInboxStore(db)
    const hello = box({ kind: 'shared', ownerUserId: ben })
    const info = box({ kind: 'shared', ownerUserId: null, groupId: 'g-sales' })
    await store.insertMailbox(hello, addr(hello.id, 'hello'))
    await store.insertMailbox(info, addr(info.id, 'info'))
    const mine = async () => (await store.listCatchAlls()).filter((c) => c.domainId === domainId)
    expect(await mine()).toEqual([])
    await store.setCatchAll({ domainId, domain, mailboxId: info.id, createdBy: run, createdAt: new Date() })
    await store.setCatchAll({ domainId, domain, mailboxId: hello.id, createdBy: run, createdAt: new Date() })
    expect(await mine()).toEqual([expect.objectContaining({ domainId, domain, mailboxId: hello.id })])
    await store.clearCatchAll(domainId)
    expect(await mine()).toEqual([])
    await store.setCatchAll({ domainId, domain, mailboxId: hello.id, createdBy: run, createdAt: new Date() })
    await store.updateMailbox(info.id, { ownerUserId: cy, groupId: null, updatedAt: new Date() })
    expect(await store.getMailbox(info.id)).toMatchObject({ kind: 'shared', ownerUserId: cy, groupId: null })
    await store.deleteMailbox(hello.id)
    expect(await mine()).toEqual([])
    await store.deleteMailbox(info.id)
  })

  it('stores a mailbox with its primary address, aliases, and keeps addresses unique', async () => {
    const store = dbInboxStore(db)
    const m = box()
    await store.insertMailbox(m, addr(m.id, 'ana.lind'))
    await store.insertAddress(addr(m.id, 'ana', false))
    expect(await store.personalMailboxOf(ana)).toMatchObject({ id: m.id, kind: 'personal' })
    expect((await store.listAddresses()).filter((a) => a.mailboxId === m.id).map((a) => [a.address, a.primary])).toEqual([
      [`ana.lind@${domain}`, true],
      [`ana@${domain}`, false],
    ])

    const other = box({ ownerUserId: ben })
    await expect(store.insertMailbox(other, addr(other.id, 'ana'))).rejects.toThrow()
    expect(await store.getMailbox(other.id)).toBeNull() // the mailbox insert rolled back with its address
  })

  it('allows one personal mailbox per member', async () => {
    const store = dbInboxStore(db)
    const again = box()
    await expect(store.insertMailbox(again, addr(again.id, `second-${run}`))).rejects.toThrow()
  })

  it('never deletes a primary address as an alias', async () => {
    const store = dbInboxStore(db)
    await store.deleteAlias(`ana.lind@${domain}`)
    expect(await store.getAddress(`ana.lind@${domain}`)).not.toBeNull()
    await store.deleteAlias(`ana@${domain}`)
    expect(await store.getAddress(`ana@${domain}`)).toBeNull()
  })

  it('stores mail, lists a folder newest first without bodies, and counts per mailbox', async () => {
    const store = dbInboxStore(db)
    const m = (await store.personalMailboxOf(ana))!
    const thread = randomUUID()
    const older = message(m.id, { id: randomUUID(), threadId: thread, receivedAt: new Date('2026-11-10T00:00:00Z'), sesMessageId: `a-${run}` })
    const newer = message(m.id, {
      id: randomUUID(),
      threadId: thread,
      receivedAt: new Date('2026-11-11T00:00:00Z'),
      sesMessageId: `b-${run}`,
      readAt: new Date(),
      sizeBytes: 100,
    })
    await store.insertMessage(older)
    await store.insertMessage(newer)
    await expect(store.insertMessage({ ...older, id: randomUUID() })).rejects.toThrow() // same SES message, same mailbox

    const list = await store.listMessages(m.id, { folder: 'inbox' }, 10)
    expect(list.map((x) => x.id)).toEqual([newer.id, older.id])
    expect(list[0]).not.toHaveProperty('textBody')
    expect(await store.getMessage(older.id)).toMatchObject({ textBody: 'Hi Ana, how are you?', from: older.from, verdicts: older.verdicts })
    expect((await store.stats()).get(m.id)).toEqual({ messages: 2, unread: 1, sizeBytes: 2148 })
  })

  const attachment = (messageId: string, partIndex: number): AttachmentRow => ({
    id: randomUUID(),
    messageId,
    partIndex,
    filename: `f${partIndex}.pdf`,
    contentType: 'application/pdf',
    sizeBytes: 10 + partIndex,
    contentId: partIndex === 1 ? 'logo@s' : null,
    checksum: `md5-${partIndex}`,
    blocked: partIndex === 1,
    createdAt: new Date(),
  })

  it('stores received mail with attachments once per mailbox, notifying the mailbox on commit', async () => {
    const store = dbInboxStore(db)
    const m = (await store.personalMailboxOf(ana))!
    const heard: string[] = []
    const listener = await sql.listen('inbox_messages', (payload) => heard.push(payload))
    try {
      const row = { ...message(m.id, { id: randomUUID(), threadId: randomUUID() }), sesMessageId: `r-${run}` }
      expect(await store.insertReceived(row, [attachment(row.id, 1), attachment(row.id, 0)])).toEqual({ stored: true })
      const retry = { ...row, id: randomUUID() }
      expect(await store.insertReceived(retry, [attachment(retry.id, 0)])).toEqual({ stored: false })
      expect(await store.getMessage(retry.id)).toBeNull()
      expect(await store.listAttachments(retry.id)).toEqual([])
      const parts = await store.listAttachments(row.id)
      expect(parts.map((a) => [a.partIndex, a.contentId, a.blocked, a.checksum])).toEqual([
        [0, null, false, 'md5-0'],
        [1, 'logo@s', true, 'md5-1'],
      ])

      // A broken attachment rolls the message back too.
      const bad = { ...message(m.id, { id: randomUUID(), threadId: randomUUID() }), sesMessageId: `bad-${run}` }
      await expect(store.insertReceived(bad, [attachment(bad.id, 0), attachment(bad.id, 0)])).rejects.toThrow()
      expect(await store.getMessage(bad.id)).toBeNull()

      for (let i = 0; i < 50 && heard.length === 0; i++) await new Promise((r) => setTimeout(r, 20))
      expect(heard).toEqual([m.id])
    } finally {
      await listener.unlisten()
    }
  })

  it('finds a thread by RFC Message-ID within one mailbox only, earliest first', async () => {
    const store = dbInboxStore(db)
    const m = (await store.personalMailboxOf(ana))!
    const other = box({ kind: 'shared', ownerUserId: null, groupId: `g-${run}` })
    await store.insertMailbox(other, addr(other.id, `shared-${run}`))
    const [tOld, tNew, tOther] = [randomUUID(), randomUUID(), randomUUID()]
    await store.insertMessage(message(m.id, { id: randomUUID(), sesMessageId: `t1-${run}`, messageId: `one-${run}@s`, threadId: tOld, receivedAt: new Date('2026-11-01') }))
    await store.insertMessage(message(m.id, { id: randomUUID(), sesMessageId: `t2-${run}`, messageId: `two-${run}@s`, threadId: tNew, receivedAt: new Date('2026-11-02') }))
    await store.insertMessage(message(other.id, { id: randomUUID(), sesMessageId: `t3-${run}`, messageId: `three-${run}@s`, threadId: tOther }))
    expect(await store.threadOf(m.id, [`two-${run}@s`, `one-${run}@s`])).toBe(tOld)
    expect(await store.threadOf(m.id, [`two-${run}@s`])).toBe(tNew)
    expect(await store.threadOf(m.id, [`three-${run}@s`])).toBeNull()
    expect(await store.threadOf(m.id, [])).toBeNull()
  })

  it('looks up exact addresses to their mailbox in the order asked', async () => {
    const store = dbInboxStore(db)
    const m = (await store.personalMailboxOf(ana))!
    await store.insertAddress(addr(m.id, `alias-${run}`, false))
    const out = await store.mailboxesFor([`alias-${run}@${domain}`, `nobody@${domain}`, `ana.lind@${domain}`])
    expect(out.map((x) => [x.address, x.mailbox.id])).toEqual([
      [`alias-${run}@${domain}`, m.id],
      [`ana.lind@${domain}`, m.id],
    ])
    expect(await store.mailboxesFor([])).toEqual([])
  })

  it('searches a folder literally and case-insensitively over subject, sender and snippet', async () => {
    const store = dbInboxStore(db)
    const m = box({ ownerUserId: ben })
    await store.insertMailbox(m, addr(m.id, `search-${run}`))
    const put = (over: Parameters<typeof message>[1]) => store.insertMessage(message(m.id, { id: randomUUID(), threadId: randomUUID(), ...over }))
    await put({ sesMessageId: `s1-${run}`, subject: 'Quarterly NUMBERS', receivedAt: new Date('2026-11-01') })
    await put({ sesMessageId: `s2-${run}`, subject: 'Lunch', from: { name: 'Jo Berg', address: 'jo@partner.example' }, snippet: 'at 100% noon', receivedAt: new Date('2026-11-02') })
    await put({ sesMessageId: `s3-${run}`, subject: 'No name', from: { name: null, address: 'robot@x.example' }, snippet: 'a_b', receivedAt: new Date('2026-11-03') })
    await put({ sesMessageId: `s4-${run}`, subject: 'quarterly in archive', folder: 'archive' })
    const subjects = async (search?: string) => (await store.listMessages(m.id, { folder: 'inbox', ...(search === undefined ? {} : { search }) }, 10)).map((x) => x.subject)
    expect(await subjects()).toEqual(['No name', 'Lunch', 'Quarterly NUMBERS'])
    expect(await subjects('quarterly')).toEqual(['Quarterly NUMBERS'])
    expect(await subjects('JO BERG')).toEqual(['Lunch'])
    expect(await subjects('partner.example')).toEqual(['Lunch'])
    expect(await subjects('robot@')).toEqual(['No name'])
    expect(await subjects('100%')).toEqual(['Lunch'])
    expect(await subjects('%')).toEqual(['Lunch'])
    expect(await subjects('a_b')).toEqual(['No name'])
    expect(await subjects('_')).toEqual(['No name'])
    expect(await subjects('\\')).toEqual([])
  })

  it('filters, sorts, spans folders for Starred and labels, and keeps labels per mail', async () => {
    const store = dbInboxStore(db)
    const m = box({ kind: 'shared', ownerUserId: null, groupId: `g3-${run}` })
    await store.insertMailbox(m, addr(m.id, `organize-${run}`))
    const put = async (over: Parameters<typeof message>[1]) => {
      const row = message(m.id, { id: randomUUID(), threadId: randomUUID(), sesMessageId: randomUUID(), ...over })
      await store.insertMessage(row)
      return row.id
    }
    const old = await put({ subject: 'old', readAt: new Date('2026-11-02'), receivedAt: new Date('2026-11-01') })
    const mid = await put({ subject: 'mid', starred: true, receivedAt: new Date('2026-11-05') })
    const arch = await put({ subject: 'arch', folder: 'archive', starred: true, receivedAt: new Date('2026-11-03') })
    await put({ subject: 'junk', folder: 'spam', starred: true, receivedAt: new Date('2026-11-04') })
    await sql`insert into inbox_attachments (message_id, part_index, filename, content_type, size_bytes, checksum, blocked)
              values (${mid}, 0, 'a.pdf', 'application/pdf', 10, 'x', false)`
    const subjects = async (q: Parameters<typeof store.listMessages>[1]) => (await store.listMessages(m.id, q, 10)).map((x) => x.subject)
    expect(await subjects({ folder: 'inbox', sort: 'oldest' })).toEqual(['old', 'mid'])
    expect(await subjects({ folder: 'inbox', filter: 'unread' })).toEqual(['mid'])
    expect(await subjects({ folder: 'inbox', filter: 'attachments' })).toEqual(['mid'])
    expect(await subjects({ folder: null, starred: true })).toEqual(['mid', 'arch'])

    const label = { id: randomUUID(), mailboxId: m.id, name: 'Clients', color: 'slate' as const, createdBy: ben, createdAt: new Date() }
    await store.insertLabel(label)
    await expect(store.insertLabel({ ...label, id: randomUUID(), name: 'CLIENTS' })).rejects.toThrow()
    expect((await store.listLabels(m.id)).map((l) => l.name)).toEqual(['Clients'])
    await store.setMessageLabel(old, label.id, true)
    await store.setMessageLabel(old, label.id, true)
    await store.setMessageLabel(arch, label.id, true)
    expect(await subjects({ folder: null, labelId: label.id })).toEqual(['arch', 'old'])
    const listed = await store.listMessages(m.id, { folder: 'inbox' }, 10)
    expect(listed.map((x) => [x.subject, x.labelIds, x.hasAttachments])).toEqual([
      ['mid', [], true],
      ['old', [label.id], false],
    ])
    await store.setMessageLabel(old, label.id, false)
    expect(await subjects({ folder: null, labelId: label.id })).toEqual(['arch'])
    await store.deleteLabel(label.id)
    expect(await store.listLabels(m.id)).toEqual([])
    expect((await store.listMessages(m.id, { folder: 'archive' }, 10))[0]!.labelIds).toEqual([])
  })

  it('tells the sidebar whenever what is unread may have changed: the mailbox’s reader, or everyone for a group’s (wish e3e3aa75)', async () => {
    const store = dbInboxStore(db)
    const mine = box({ kind: 'shared', ownerUserId: cy })
    const group = box({ kind: 'shared', ownerUserId: null, groupId: `g3-${run}` })
    await store.insertMailbox(mine, addr(mine.id, `live-${run}`))
    await store.insertMailbox(group, addr(group.id, `live2-${run}`))
    const heard: unknown[] = []
    const listener = await sql.listen('ee_live', (payload) => {
      const s = JSON.parse(payload) as { to: string | null; topic: string }
      if (s.topic === 'module:email' && (s.to === cy || s.to === null)) heard.push(s.to)
    })
    const next = async (run: () => Promise<unknown>) => {
      heard.length = 0
      await run()
      for (let i = 0; i < 50 && heard.length === 0; i++) await new Promise((r) => setTimeout(r, 20))
      return [...heard]
    }
    try {
      const row = { ...message(mine.id, { id: randomUUID(), threadId: randomUUID() }), sesMessageId: `live1-${run}` }
      expect(await next(() => store.insertReceived(row, []))).toEqual([cy])
      expect(await next(() => store.updateMessage(row.id, { readAt: new Date() }))).toEqual([cy])
      expect(await next(() => store.sortToSpam(row.id))).toEqual([cy])
      expect(await next(() => store.deleteMessage(row.id))).toEqual([cy])
      const shared = { ...message(group.id, { id: randomUUID(), threadId: randomUUID() }), sesMessageId: `live2-${run}` }
      expect(await next(() => store.insertReceived(shared, []))).toEqual([null])
      // A star changes no number.
      heard.length = 0
      await store.updateMessage(shared.id, { starred: true })
      await new Promise((r) => setTimeout(r, 100))
      expect(heard).toEqual([])
    } finally {
      await listener.unlisten()
    }
  })

  it('remembers trusted senders per mailbox, idempotently; they go with the mailbox', async () => {
    const store = dbInboxStore(db)
    const m = box({ kind: 'shared', ownerUserId: cy })
    await store.insertMailbox(m, addr(m.id, `trust-${run}`))
    const row = { mailboxId: m.id, address: 'mara@sender.example', createdBy: cy, createdAt: new Date() }
    await store.trustSender(row)
    await store.trustSender(row)
    expect(await store.isTrustedSender(m.id, row.address)).toBe(true)
    expect(await store.isTrustedSender(m.id, 'other@sender.example')).toBe(false)
    await store.distrustSender(m.id, row.address)
    await store.distrustSender(m.id, row.address)
    expect(await store.isTrustedSender(m.id, row.address)).toBe(false)
    await store.trustSender(row)
    await store.deleteMailbox(m.id)
    expect((await sql`select 1 from mailbox_trusted_senders where mailbox_id = ${m.id}`).length).toBe(0)
  })

  it('counts per folder, lists a thread oldest first, and changes a mail with a notify', async () => {
    const store = dbInboxStore(db)
    const m = box({ kind: 'shared', ownerUserId: null, groupId: `g2-${run}` })
    await store.insertMailbox(m, addr(m.id, `thread-${run}`))
    const thread = randomUUID()
    const first = message(m.id, { id: randomUUID(), threadId: thread, sesMessageId: `th1-${run}`, receivedAt: new Date('2026-11-01') })
    const second = message(m.id, { id: randomUUID(), threadId: thread, sesMessageId: `th2-${run}`, receivedAt: new Date('2026-11-02'), folder: 'spam' })
    await store.insertMessage(second)
    await store.insertMessage(first)
    await store.insertMessage(message(m.id, { id: randomUUID(), threadId: randomUUID(), sesMessageId: `th3-${run}`, readAt: new Date() }))
    expect(Object.fromEntries(await store.folderCounts(m.id))).toEqual({ inbox: { total: 2, unread: 1 }, spam: { total: 1, unread: 1 } })
    expect((await store.threadMessages(m.id, thread)).map((x) => [x.id, x.textBody])).toEqual([
      [first.id, first.textBody],
      [second.id, second.textBody],
    ])

    const heard: string[] = []
    const listener = await sql.listen('inbox_messages', (payload) => heard.push(payload))
    try {
      const readAt = new Date('2026-11-12T11:00:00Z')
      await store.updateMessage(second.id, { folder: 'inbox', readAt, starred: true })
      expect(await store.getMessage(second.id)).toMatchObject({ folder: 'inbox', readAt, starred: true })
      await expect(store.updateMessage(randomUUID(), { starred: true })).rejects.toThrow()
      for (let i = 0; i < 50 && heard.length === 0; i++) await new Promise((r) => setTimeout(r, 20))
      expect(heard).toEqual([m.id])
    } finally {
      await listener.unlisten()
    }
  })

  it('reads one attachment by id', async () => {
    const store = dbInboxStore(db)
    const m = (await store.personalMailboxOf(ana))!
    const row = { ...message(m.id, { id: randomUUID(), threadId: randomUUID() }), sesMessageId: `att-${run}` }
    const a = attachment(row.id, 0)
    await store.insertReceived(row, [a])
    expect(await store.getAttachment(a.id)).toMatchObject({ id: a.id, messageId: row.id, partIndex: 0, checksum: 'md5-0' })
    expect(await store.getAttachment(randomUUID())).toBeNull()
  })

  it('disables a mailbox', async () => {
    const store = dbInboxStore(db)
    const m = (await store.personalMailboxOf(ana))!
    const at = new Date('2026-11-12T10:00:00Z')
    await store.updateMailbox(m.id, { disabledAt: at, updatedAt: at })
    expect((await store.getMailbox(m.id))?.disabledAt?.toISOString()).toBe(at.toISOString())
  })

  it('keeps drafts with their files; a write or send only from the current version; gone with the mailbox', async () => {
    const drafts = dbDraftStore(db)
    const m = box({ kind: 'shared', ownerUserId: ben })
    await dbInboxStore(db).insertMailbox(m, addr(m.id, 'drafts'))
    const at = new Date()
    const d = { id: randomUUID(), mailboxId: m.id, mode: 'new' as const, parentId: null, to: 'mara@sen', cc: '', bcc: 'b@x.co', subject: 's', body: 'b', origin: 'person' as const, suggested: false, version: 1, sendingAt: null, createdBy: ben, updatedBy: ben, createdAt: at, updatedAt: at }
    const file = (position: number) => ({ id: randomUUID(), draftId: d.id, position, filename: `${position}.txt`, contentType: 'text/plain', sizeBytes: 3, bytes: new Uint8Array([0, 255, position]), createdAt: at })
    const first = file(0)
    await drafts.insert(d, [first])
    expect(await drafts.get(d.id)).toEqual(d)
    expect((await drafts.files(d.id))[0]!.bytes).toEqual(new Uint8Array([0, 255, 0]))
    const patch = { body: 'b2', updatedBy: ben, updatedAt: new Date() }
    expect(await drafts.update(d.id, 1, patch, { add: [file(1)], remove: [first.id] })).toMatchObject({ version: 2, body: 'b2' })
    expect(await drafts.update(d.id, 1, patch, { add: [file(2)], remove: [] })).toBeNull()
    expect((await drafts.attachments(d.id)).map((a) => a.filename)).toEqual(['1.txt'])
    expect(await drafts.list(m.id, 10)).toMatchObject([{ id: d.id, hasAttachments: true }])
    expect(await drafts.claimSending(d.id, 2, new Date())).toBe(true)
    expect(await drafts.claimSending(d.id, 2, new Date())).toBe(false)
    expect(await drafts.update(d.id, 2, patch, { add: [], remove: [] })).toBeNull()
    expect(await drafts.delete(d.id, 2)).toBe(false)
    await drafts.releaseSending(d.id)
    expect(await drafts.delete(d.id, 2)).toBe(true)
    await drafts.insert(d, [])
    expect(await drafts.count(m.id)).toBe(1)
    await dbInboxStore(db).deleteMailbox(m.id)
    expect(await drafts.get(d.id)).toBeNull()
  })

  it('an AI reply suggestion is out of Drafts until taken up, and goes with its mail being put away', async () => {
    const drafts = dbDraftStore(db)
    const store = dbInboxStore(db)
    const m = box({ kind: 'shared', ownerUserId: ben })
    await store.insertMailbox(m, addr(m.id, 'suggest'))
    const mail = message(m.id, { id: randomUUID(), threadId: randomUUID(), sesMessageId: `sug-${run}` })
    await store.insertMessage(mail)
    const at = new Date()
    const row = (suggested: boolean) => ({ id: randomUUID(), mailboxId: m.id, mode: 'reply' as const, parentId: mail.id, to: 'mara@sen', cc: '', bcc: '', subject: 'Re', body: 'b', origin: 'ai' as const, suggested, version: 1, sendingAt: null, createdBy: null, updatedBy: null, createdAt: at, updatedAt: at })
    const s = row(true)
    const old = row(false)
    await drafts.insert(s, [])
    await drafts.insert(old, [])
    expect((await drafts.list(m.id, 10)).map((d) => d.id)).toEqual([old.id])
    expect(await drafts.count(m.id)).toBe(1)
    expect(await drafts.adopt(s.id, 2, ben, new Date())).toBeNull()
    expect(await drafts.adopt(s.id, 1, ben, new Date())).toMatchObject({ suggested: false, version: 2, updatedBy: ben })
    expect(await drafts.count(m.id)).toBe(2)
    const again = row(true)
    await drafts.insert(again, [])
    await drafts.dropSuggestions([mail.id])
    expect(await drafts.get(again.id)).toBeNull()
    expect(await drafts.get(s.id)).not.toBeNull()
    expect(await drafts.get(old.id)).not.toBeNull()
  })

  it('keeps one signature per person and mailbox; it goes with the mailbox', async () => {
    const store = dbInboxStore(db)
    const m = box({ kind: 'shared', ownerUserId: ben })
    await store.insertMailbox(m, addr(m.id, 'sign'))
    const row = { mailboxId: m.id, userId: ben, text: 'Ben', updatedAt: new Date() }
    await store.setSignature(row)
    await store.setSignature({ ...row, text: 'Ben Ode' })
    await store.setSignature({ ...row, userId: cy, text: 'Cy' })
    expect(await store.listSignatures(ben)).toEqual([{ ...row, text: 'Ben Ode' }])
    await store.clearSignature(m.id, ben)
    expect(await store.listSignatures(ben)).toEqual([])
    await store.deleteMailbox(m.id)
    expect(await store.listSignatures(cy)).toEqual([])
  })

  it('keeps what was read ahead once per mail; a to-do is taken once', async () => {
    const store = dbInboxStore(db)
    const triage = dbTriageStore(db)
    const m = box({ kind: 'shared', ownerUserId: ben })
    await store.insertMailbox(m, addr(m.id, 'triage'))
    expect(await store.getMailbox(m.id)).toMatchObject({ aiTriage: true, aiReplies: true })
    const mail = message(m.id, { id: randomUUID(), threadId: randomUUID(), sesMessageId: `tri-${run}` })
    await store.insertMessage(mail)
    const row = { messageId: mail.id, needsAction: true, needsReply: null, summary: null, replyState: 'none' as const, createdAt: new Date() }
    const todo = { id: randomUUID(), messageId: mail.id, position: 0, text: 'Call Mara', takenBy: null, takenAt: null, taskId: null }
    await triage.save(row, [todo])
    await triage.save({ ...row, needsAction: false }, [{ ...todo, id: randomUUID() }])
    expect((await triage.getMany([mail.id])).get(mail.id)).toEqual({ ...row, todos: [todo] })
    expect(await triage.takeTodo(todo.id, ben, new Date())).toBe(true)
    expect(await triage.takeTodo(todo.id, ana, new Date())).toBe(false)
    await triage.setTodoTask(todo.id, 'task:1')
    expect(await triage.getTodo(todo.id)).toMatchObject({ takenBy: ben, taskId: 'task:1' })
    await store.deleteMailbox(m.id)
    expect((await triage.getMany([mail.id])).size).toBe(0)
  })
})
