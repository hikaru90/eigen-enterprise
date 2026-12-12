import type { CompanyFixture, CoworkerKey, MemberKey, SeatKey } from '../types'
import { createHash, randomUUID } from 'node:crypto'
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
import { idIn, runAsPerson } from '../locked-modules'
import { localDateOf } from './time'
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
 *   speech-to-text, so they are written as rows of the calls module's core
 *   tables (call, call_guest, call_participant, call_transcript_segment), the
 *   rows its stores write (the module ships from its own repo; no tool ends a
 *   call that never ran);
 * - message times — messages.post stamps now: each conversation, membership
 *   and message is moved back to its fixture time after the tool wrote it.
 *
 * Everything else goes through a service or a registry tool: groups and the
 * mailboxes through the core's services; a person's thoughts through Memory's
 * capture queue, a co-worker's through memory.capture_thought as the
 * co-worker; Drive files and their sharing, the AI co-workers, channels, DMs, messages, calendar events and
 * contacts through those modules' registry tools on the booted kernel (their
 * bundles, modules.lock.json), run as the person (../locked-modules.ts).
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
  /** The booted kernel's registry: people run the modules' tools through it, co-workers capture their thoughts as themselves. */
  registry: Pick<KernelRegistry, 'execute'>
}

const minutesBefore = (anchor: Date, minutes: number) => new Date(anchor.getTime() - minutes * 60_000)

export async function seedCompany(f: CompanyFixture, opts: SeedOptions): Promise<SeededIds> {
  const { anchor } = opts
  const member = Object.fromEntries(f.members.map((m) => [m.key, m.id])) as Record<MemberKey, string>
  // Filled as coworkers.create answers (the tool picks the id).
  const coworker = {} as Record<CoworkerKey, string>
  const seat = { ...member } as Record<SeatKey, string>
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

  // A gated tool waits for the owner's approval, as in the app; the owner approves it.
  const as = <T = unknown>(userId: string, tool: string, input: Record<string, unknown>) => runAsPerson<T>(opts.registry, userId, tool, input, { approvedBy: owner.id })

  // ── AI co-workers (coworkers.create as the owner: user row kind coworker + role card + seat in the org chart), managers first ──
  // On eigenInference the company's slot picks a co-worker's model and the tool refuses one (as the
  // form hides it); on the company's own key each co-worker gets its fixture model.
  const { companySlotSource } = await import('$lib/server/llm/slots')
  const ownModels = (await companySlotSource(null)) !== 'eigeninference'
  for (const c of f.coworkers) {
    const manager = seat[c.reportsTo]
    if (!manager) throw new Error(`seed: co-worker ${c.key} reports to ${c.reportsTo}, who is not seeded before it`)
    const view = await as<{ id?: unknown }>(owner.id, 'coworkers.create', { template_id: c.templateId, name: c.name, ...(ownModels ? { model_id: c.modelId } : {}), reports_to_user_id: manager })
    if (typeof view.id !== 'string') throw new Error(`seed: coworkers.create answered without an id: ${JSON.stringify(view).slice(0, 300)}`)
    coworker[c.key] = view.id
    seat[c.key] = coworker[c.key]
  }

  // ── groups (service; the company data repo) ──
  const groups = await groupDeps()
  for (const g of f.groups) {
    const view = await createGroup({ id: owner.id, role: 'owner' }, { name: g.name, memberIds: g.members.map((k) => member[k]) }, groups)
    put(g.id, view.id)
  }

  // ── channels, DMs, messages (the messages tools as each person; then moved back to their fixture times) ──
  const backdate = async (conversationId: string, at: Date) => {
    await appSql`update message_conversations set created_at = ${at.toISOString()}::timestamptz where id = ${conversationId}`
    await appSql`update message_conversation_members set joined_at = ${at.toISOString()}::timestamptz where conversation_id = ${conversationId}`
  }
  const post = async (author: string, conversationId: string, text: string, at: Date) => {
    const id = idIn(await as(author, 'messages.post', { conversation_id: conversationId, body: text }), 'message', 'messages.post')
    await appSql`update messages set created_at = ${at.toISOString()}::timestamptz where id = ${id}`
    return id
  }
  for (const ch of f.channels) {
    const creator = ch.private ? ch.members![0]! : 'martin'
    const others = ch.private ? ch.members!.slice(1).map((k) => seat[k]) : undefined
    const conv = idIn(await as(seat[creator], 'messages.create_channel', { name: ch.name, topic: ch.topic, private: ch.private, ...(others ? { user_ids: others } : {}) }), 'conversation', 'messages.create_channel')
    await backdate(conv, minutesBefore(anchor, 30 * 24 * 60))
    put(ch.id, conv)
    for (const m of ch.messages) put(m.id, await post(member[m.author], conv, m.text, minutesBefore(anchor, m.minutesAgo)))
  }
  for (const dm of f.dms) {
    const conv = idIn(await as(member[dm.members[0]], 'messages.open_dm', { user_ids: [member[dm.members[1]]] }), 'conversation', 'messages.open_dm')
    await backdate(conv, minutesBefore(anchor, 30 * 24 * 60))
    put(dm.id, conv)
    for (const m of dm.messages) put(m.id, await post(member[m.author], conv, m.text, minutesBefore(anchor, m.minutesAgo)))
  }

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

  // ── calls + transcripts (direct: the rows the calls module's stores write; see the header) ──
  // A guest's identity in a call is `guest:<guest id>` (guestIdentity in hikaru90/ee-mod-calls).
  const guestIdentity = (guestId: string) => `guest:${guestId}`
  for (const call of f.calls) {
    const id = randomUUID()
    const startedAt = minutesBefore(anchor, call.minutesAgo)
    const endedAt = new Date(startedAt.getTime() + call.durationMinutes * 60_000)
    const guests = call.guestEmails.map((email) => ({ id: randomUUID(), email, tokenHash: createHash('sha256').update(randomUUID()).digest('hex'), displayName: null as string | null }))
    const guestByName = new Map<string, string>()
    for (const l of call.lines) {
      if (typeof l.speaker === 'object' && !guestByName.has(l.speaker.guest)) {
        const g = guests[guestByName.size]
        if (!g) throw new Error(`seed: call ${call.id} has more guest speakers than guests`)
        g.displayName = l.speaker.guest
        guestByName.set(l.speaker.guest, g.id)
      }
    }
    await appSql.begin(async (tx) => {
      await tx`insert into call (id, room_name, context_kind, context_id, title, started_by, state, started_at, ended_at, scheduled_start, scheduled_end, external_url)
        values (${id}, ${`eval-${id}`}, 'meeting', null, ${call.title}, ${member[call.startedBy]}, 'ended', ${startedAt.toISOString()}::timestamptz, ${endedAt.toISOString()}::timestamptz, ${startedAt.toISOString()}::timestamptz, ${endedAt.toISOString()}::timestamptz, null)`
      for (const g of guests) {
        await tx`insert into call_guest (id, call_id, email, token_hash, invited_by, invited_at, display_name, revoked_at)
          values (${g.id}, ${id}, ${g.email}, ${g.tokenHash}, ${member[call.startedBy]}, ${startedAt.toISOString()}::timestamptz, ${g.displayName}, null)`
      }
      for (const userId of [...call.participants.map((k) => member[k]), ...guests.map((g) => guestIdentity(g.id))]) {
        await tx`insert into call_participant (call_id, user_id, invited_at, joined_at, left_at, response, transcribe)
          values (${id}, ${userId}, ${startedAt.toISOString()}::timestamptz, ${startedAt.toISOString()}::timestamptz, ${endedAt.toISOString()}::timestamptz, 'accepted', true)`
      }
      const step = (call.durationMinutes * 60_000) / call.lines.length
      for (const [i, l] of call.lines.entries()) {
        const from = new Date(startedAt.getTime() + i * step)
        const speaker = typeof l.speaker === 'string'
          ? { id: member[l.speaker], kind: 'member', name: f.members.find((m) => m.key === l.speaker)!.name }
          : { id: guestIdentity(guestByName.get(l.speaker.guest)!), kind: 'guest', name: l.speaker.guest }
        await tx`insert into call_transcript_segment (call_id, speaker_id, speaker_kind, speaker_name, started_at, ended_at, text)
          values (${id}, ${speaker.id}, ${speaker.kind}, ${speaker.name}, ${from.toISOString()}::timestamptz, ${new Date(from.getTime() + step - 1000).toISOString()}::timestamptz, ${l.text})`
      }
    })
    put(call.id, id)
  }

  // ── Drive (its tools as each owner: upload + sharing) ──
  for (const file of f.drive) {
    const owner = member[file.owner]
    const bytes = file.kind === 'md' ? new TextEncoder().encode(file.content) : buildPptx(file.slides)
    const mime = file.kind === 'md' ? 'text/markdown' : OFFICE_MIME.pptx
    const { file: view } = await as<{ file: { id: string } }>(owner, 'drive.upload', { name: file.name, mime_type: mime, content_base64: Buffer.from(bytes).toString('base64'), folder_id: null, on_conflict: 'fail' })
    if (file.grant === 'everyone') await as(owner, 'drive.set_sharing', { type: 'file', id: view.id, grants: [{ subject: { kind: 'company' }, level: 'view' }] })
    else if (file.grant !== 'private') {
      await as(owner, 'drive.set_sharing', { type: 'file', id: view.id, grants: file.grant.members.map((k) => ({ subject: { kind: 'user', userId: member[k] }, level: 'view' })) })
    }
    put(file.id, view.id)
  }

  // ── calendar (calendar.create_event as the event's owner) ──
  for (const ev of f.events) {
    const date = localDateOf(anchor, f.company.timeZone, ev.dayOffset)
    const out = await as(member[ev.owner], 'calendar.create_event', {
      title: ev.title,
      notes: ev.notes,
      location: '',
      all_day: false,
      start: `${date}T${ev.start}`,
      end: `${date}T${ev.end}`,
      time_zone: f.company.timeZone,
      visibility: ev.visibility,
      rrule: null,
      attendees: ev.attendees.map((k) => ({ member_id: member[k] })),
    })
    put(ev.id, idIn(out, 'event', 'calendar.create_event'))
  }

  // ── contacts (contacts.create as the owner, then contacts.set_shared for the fixture's sharing) ──
  for (const c of f.contacts) {
    const out = await as<{ id?: unknown }>(member[c.owner], 'contacts.create', { name: c.name, organisation: c.organisation, title: c.title, channels: [{ type: 'email', value: c.email }], met_how: c.metHow, why_relevant: c.whyRelevant, owner_id: member[c.owner] })
    if (typeof out.id !== 'string') throw new Error(`seed: contacts.create answered without an id: ${JSON.stringify(out).slice(0, 300)}`)
    await as(member[c.owner], 'contacts.set_shared', { id: out.id, shared: c.shared })
    put(c.id, out.id)
  }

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
