import type { CompanyFixture, CoworkerKey, MemberKey, SeatKey } from '../types'
import { randomUUID } from 'node:crypto'
import { coworkerPrincipal } from '$lib/kernel/principals'
import type { KernelRegistry } from '$lib/kernel/registry'
import { OFFICE_MIME } from '$lib/office/kinds'
import { enrichQueuedThought } from '$lib/server/capture/enrich-queued-thought'
import { queueCapture } from '$lib/server/capture/queue-capture'
import { appSql, createScopedDrizzle } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { mailDomains } from '$lib/server/db/email.schema'
import { groupDeps } from '$lib/server/members'
import { createGroup } from '$lib/server/members/groups'
import { dbInboxStore } from '../../../src/lib/core-modules/email/inbox/db-store'
import { inboxDeps } from '../../../src/lib/core-modules/email/inbox/live'
import { assignPersonalMailbox, createSharedMailbox } from '../../../src/lib/core-modules/email/inbox/service'
import { withEvalDb } from '../../harness/eval-context'
import { driveBundle, notPorted } from '../locked-modules'
import { buildPptx } from './pptx'

/**
 * Seeds the fixture into an EMPTY eval database (db.ts recreates it) through
 * the real services wherever one exists, so the fixture follows the product
 * as it changes. Direct writes, each because no service can do it here:
 *
 * - `user` rows — members join only by invite + emailed sign-in code;
 * - `mail_domains` — a domain is added through Amazon SES (Owlery);
 * - received mail — arrives only as an SES receipt + raw S3 object, so it is
 *   written through the inbox store (`insertMessage`), the layer ingest uses;
 * - the call and its transcript — a call needs LiveKit and transcripts need
 *   speech-to-text, so they are written through the calls and transcript
 *   stores the service itself uses.
 *
 * Everything else — groups, the mailboxes, thoughts — goes through the
 * services (a person's thoughts through Memory's capture queue; a co-worker's
 * through memory.capture_thought as the co-worker, the way it captures in a
 * turn); Drive files and their sharing through Drive's tools (its verified
 * bundle). The AI co-workers, channels, DMs, messages, calls, calendar events
 * and contacts went through those modules' services, which ship from their
 * own repos since module repos batch 2: those steps fail loud until they are
 * ported onto the modules' registry tools (../locked-modules.ts).
 */

export type SeededIds = {
  member: Record<MemberKey, string>
  coworker: Record<CoworkerKey, string>
  /** Every seat's user id: people and co-workers. */
  seat: Record<SeatKey, string>
  /** fixture id → product id (conversations, mailboxes, groups, messages, mail, calls, files, events, contacts, thoughts). */
  ids: Map<string, string>
}

export type SeedOptions = {
  anchor: Date
  /** Run Memory's enrichment (embeddings + extraction; needs a model) so retrieval by meaning works. */
  enrichThoughts: boolean
  /** The booted kernel's registry: co-workers capture their thoughts through it, as themselves. */
  registry: Pick<KernelRegistry, 'execute'>
}

const minutesBefore = (anchor: Date, minutes: number) => new Date(anchor.getTime() - minutes * 60_000)

export async function seedCompany(f: CompanyFixture, opts: SeedOptions): Promise<SeededIds> {
  const { anchor } = opts
  const member = Object.fromEntries(f.members.map((m) => [m.key, m.id])) as Record<MemberKey, string>
  const coworker = Object.fromEntries(f.coworkers.map((c) => [c.key, c.id])) as Record<CoworkerKey, string>
  const seat: Record<SeatKey, string> = { ...member, ...coworker }
  const ids = new Map<string, string>()
  const put = (fixtureId: string, productId: string) => {
    if (ids.has(fixtureId)) throw new Error(`seed: ${fixtureId} seeded twice`)
    ids.set(fixtureId, productId)
  }
  const owner = f.members.find((m) => m.role === 'owner')
  if (!owner) throw new Error('seed: the fixture has no owner')

  // ── members (direct: no service creates a user) ──
  await authDb.insert(user).values(
    f.members.map((m, i) => ({
      id: m.id,
      name: m.name,
      firstName: m.firstName,
      lastName: m.lastName,
      email: m.email,
      emailVerified: true,
      onboardingCompleted: true,
      role: m.role,
      accountKind: 'production' as const,
      createdAt: minutesBefore(anchor, 90 * 24 * 60 - i),
    })),
  )

  // ── AI co-workers: the coworkers service, which ships from its own repo (not ported yet) ──
  if (f.coworkers.length) notPorted('coworkers', 'seeding the AI co-workers (createCoworker)')

  // ── groups (service; the company data repo) ──
  const groups = await groupDeps()
  for (const g of f.groups) {
    const view = await createGroup({ id: owner.id, role: 'owner' }, { name: g.name, memberIds: g.members.map((k) => member[k]) }, groups)
    put(g.id, view.id)
  }

  // ── channels, DMs, messages: the messages service, which ships from its own repo (not ported yet) ──
  if (f.channels.length || f.dms.length) notPorted('messages', 'seeding the channels, DMs and messages')

  // ── mail: domain (direct), mailbox (service), received mail (inbox store) ──
  const db = createScopedDrizzle(appSql)
  const [domain] = await db
    .insert(mailDomains)
    .values({ name: f.company.domain, region: 'eu-central-1', status: 'SUCCESS', dkimSelector: 'eval', dkimStatus: 'SUCCESS', receiving: true, isVerifying: false, createdBy: owner.id })
    .returning({ id: mailDomains.id })
  if (!domain) throw new Error('seed: mail domain insert returned nothing')
  const inbox = { ...(await inboxDeps()), domains: async () => [{ id: domain.id, name: f.company.domain }] }
  for (const box of f.mailboxes) {
    if ('owner' in box) {
      const view = await assignPersonalMailbox(inbox, owner.id, { memberId: member[box.owner], localPart: box.localPart, domainId: domain.id, displayName: box.displayName })
      put(box.id, view.id)
      continue
    }
    const groupId = ids.get(box.groupId)
    if (!groupId) throw new Error(`seed: mailbox ${box.id} names unseeded group ${box.groupId}`)
    const view = await createSharedMailbox(inbox, owner.id, { groupId, localPart: box.localPart, domainId: domain.id, displayName: box.displayName })
    put(box.id, view.id)
  }
  const inboxStore = dbInboxStore(db)
  for (const mail of f.mail) {
    const box = f.mailboxes.find((b) => b.id === mail.mailboxId)!
    const at = minutesBefore(anchor, mail.minutesAgo)
    const id = randomUUID()
    await inboxStore.insertMessage({
      id,
      mailboxId: ids.get(box.id)!,
      folder: 'inbox',
      threadId: randomUUID(),
      messageId: mail.messageId,
      sesMessageId: null,
      inReplyTo: null,
      references: [],
      from: mail.from,
      to: [{ name: box.displayName, address: `${box.localPart}@${f.company.domain}` }],
      cc: [],
      bcc: [],
      subject: mail.subject,
      snippet: mail.text.slice(0, 140),
      textBody: mail.text,
      htmlBody: null,
      receivedAt: at,
      readAt: null,
      starred: false,
      verdicts: { spam: 'PASS', virus: 'PASS', spf: 'PASS', dkim: 'PASS', dmarc: 'PASS' },
      rawS3Key: null,
      sizeBytes: new TextEncoder().encode(mail.text).byteLength,
      createdAt: at,
    })
    put(mail.id, id)
  }

  // ── calls + transcripts: the calls and transcript stores, which ship from its own repo (not ported yet) ──
  if (f.calls.length) notPorted('calls', 'seeding the calls and their transcripts')

  // ── Drive (its tools from the verified bundle, as each owner: upload + sharing) ──
  const drive = await driveBundle()
  for (const file of f.drive) {
    const owner = member[file.owner]
    const bytes = file.kind === 'md' ? new TextEncoder().encode(file.content) : buildPptx(file.slides)
    const mime = file.kind === 'md' ? 'text/markdown' : OFFICE_MIME.pptx
    const { file: view } = await drive.call<{ file: { id: string } }>('drive.upload', owner, { name: file.name, mime_type: mime, content_base64: Buffer.from(bytes).toString('base64'), folder_id: null, on_conflict: 'fail' })
    if (file.grant === 'everyone') await drive.call('drive.set_sharing', owner, { type: 'file', id: view.id, grants: [{ subject: { kind: 'company' }, level: 'view' }] })
    else if (file.grant !== 'private') {
      await drive.call('drive.set_sharing', owner, { type: 'file', id: view.id, grants: file.grant.members.map((k) => ({ subject: { kind: 'user', userId: member[k] }, level: 'view' })) })
    }
    put(file.id, view.id)
  }

  // ── calendar events and contacts: their services ship from their own repos (not ported yet) ──
  if (f.events.length) notPorted('calendar', 'seeding the calendar events')
  if (f.contacts.length) notPorted('contacts', 'seeding the contacts')

  // ── thoughts (a person's: Memory's capture queue, under their row-level security; a co-worker's: its own capture tool) ──
  for (const [i, t] of f.thoughts.entries()) {
    const ownerId = seat[t.owner]
    const cwKey = f.coworkers.find((c) => c.key === t.owner)?.key
    if (cwKey) {
      const out = (await opts.registry.execute('memory.capture_thought', { raw: t.text }, {
        principal: coworkerPrincipal(ownerId, `coworker-${ownerId}`),
        requestId: randomUUID(),
      })) as { thoughtId?: unknown }
      if (typeof out.thoughtId !== 'string') throw new Error(`seed: ${t.id} was captured without a thought id`)
      const thoughtId = out.thoughtId
      if (opts.enrichThoughts) await withEvalDb(ownerId, () => enrichQueuedThought(ownerId, thoughtId, {}))
      put(t.id, thoughtId)
      continue
    }
    const thoughtId = await withEvalDb(ownerId, async () => {
      const queued = await queueCapture(ownerId, t.text, { source: 'eval', skipWorker: true, capturedAt: minutesBefore(anchor, (i + 1) * 6 * 60) })
      if (opts.enrichThoughts) await enrichQueuedThought(ownerId, queued.thoughtId, {})
      return queued.thoughtId
    })
    put(t.id, thoughtId)
  }

  return { member, coworker, seat, ids }
}
