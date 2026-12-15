import type { InteractionReport, InteractionsBackfill } from '$lib/server/interactions/types'
import type { InboxStore, MailboxRow, MailMeta, MessageRow } from './store'
import { normalizeInteractionAddress } from '$lib/server/interactions/types'

/**
 * The inbox reports to the interaction ledger (plan/phase-crm.md §3.1): every mail a mailbox
 * receives or sends is one interaction — who (From, To, Cc), when, which direction, which mailbox
 * and member on our side. Metadata only: the subject, snippet and body never leave the inbox (the
 * ledger reads MailMeta, which has none of them).
 *
 * - **Direction is structure:** every participant one of the company's addresses (a mailbox's, or a
 *   member's own account) → internal; From is this mailbox's address or alias → outbound; else inbound.
 * - **Spam is no interaction:** mail in Spam is withdrawn (it arrives there, or a reader moves it
 *   there); "Not spam" reports it again. Trash and Archive stay (the exchange still happened).
 * - **The member:** a personal mailbox's member; a shared mailbox has none (`memberUserId` null) and
 *   its address is the channel (`via`), so "info@ talked to them" reads as the company's.
 * - **Bcc is left out:** only the sender's own copy has it, and the ledger is visible to every member.
 * - **Gone for good:** mail is deleted for good only with its mailbox (email.mailbox_delete):
 *   every mail of it is withdrawn.
 * - An address that is no address (a malformed header) identifies no one and is left out; a mail
 *   left with no participant is not reported.
 */

export const EMAIL_LEDGER_MODULE = 'email'

/** The company's side, read once per batch. */
export type MailSides = {
  mailboxes: Map<string, MailboxRow>
  /** Mailbox id → its addresses, primary first (lower case). */
  addressesOf: Map<string, string[]>
  /** Every mailbox address and every member's own account address (lower case). */
  company: Set<string>
}

export async function loadMailSides(
  store: Pick<InboxStore, 'listMailboxes' | 'listAddresses'>,
  memberAddresses: () => Promise<string[]>,
): Promise<MailSides> {
  const [boxes, addresses, members] = await Promise.all([store.listMailboxes(), store.listAddresses(), memberAddresses()])
  const addressesOf = new Map<string, string[]>()
  const company = new Set<string>()
  // listAddresses: primary first per mailbox.
  for (const a of addresses) {
    const address = a.address.toLowerCase()
    addressesOf.set(a.mailboxId, [...(addressesOf.get(a.mailboxId) ?? []), address])
    company.add(address)
  }
  for (const m of members) {
    const n = normalizeInteractionAddress(m)
    if (n !== null) company.add(n)
  }
  return { mailboxes: new Map(boxes.map((b) => [b.id, b])), addressesOf, company }
}

export const mailMetaOf = (m: MessageRow): MailMeta => ({
  id: m.id,
  mailboxId: m.mailboxId,
  folder: m.folder,
  messageId: m.messageId,
  from: m.from,
  to: m.to,
  cc: m.cc,
  receivedAt: m.receivedAt,
})

/** The ledger's report of one stored mail; null = it is no interaction (Spam, or no one identifiable). */
export function mailInteraction(mail: MailMeta, sides: MailSides): InteractionReport | null {
  const mailbox = sides.mailboxes.get(mail.mailboxId)
  if (!mailbox) throw new Error(`mail ${mail.id} names mailbox ${mail.mailboxId}, which does not exist`)
  if (mail.folder === 'spam') return null
  const own = sides.addressesOf.get(mailbox.id) ?? []
  if (own.length === 0) throw new Error(`mailbox ${mailbox.id} has no address`)
  const participants: InteractionReport['participants'] = []
  const add = (raw: string, role: 'from' | 'to' | 'cc') => {
    const address = normalizeInteractionAddress(raw)
    if (address !== null && !participants.some((p) => p.address === address && p.role === role)) participants.push({ address, role })
  }
  add(mail.from.address, 'from')
  for (const p of mail.to) add(p.address, 'to')
  for (const p of mail.cc) add(p.address, 'cc')
  if (participants.length === 0) return null
  const from = normalizeInteractionAddress(mail.from.address)
  const direction = participants.every((p) => sides.company.has(p.address))
    ? 'internal'
    : from !== null && own.includes(from)
      ? 'outbound'
      : 'inbound'
  return {
    sourceKind: 'mail',
    sourceId: mail.id,
    occurredAt: mail.receivedAt,
    direction,
    memberUserId: mailbox.kind === 'personal' ? mailbox.ownerUserId : null,
    via: own[0]!,
    exchangeId: mail.messageId,
    participants,
  }
}

/** The ledger as the inbox reports to it (bound to module `email`). */
export type MailLedger = {
  /** `backfill`: stored without `interactions.recorded`. */
  report(reports: InteractionReport[], options?: { backfill?: boolean }): Promise<unknown>
  withdraw(sourceIds: string[]): Promise<unknown>
  isOptedOut(memberUserId: string): Promise<boolean>
}

export type MailReporterDeps = {
  store: Pick<InboxStore, 'listMailboxes' | 'listAddresses' | 'scanMailMeta'>
  /** Every member's own account address (harness accounts left out, as the inbox's members). */
  memberAddresses: () => Promise<string[]>
  ledger: MailLedger
}

/** Reports and withdrawals per call to the ledger (and the backfill's page size). */
export const MAIL_LEDGER_BATCH = 500

export type MailReporter = {
  /** Reports these mails (a mail in Spam is withdrawn instead). */
  reportMail(mails: MailMeta[]): Promise<{ reported: number; withdrawn: number }>
  withdrawMail(ids: string[]): Promise<void>
  /** Every stored mail once (`memberUserId` set: only that member's personal mailbox); counts by kind. */
  backfill: InteractionsBackfill
}

export function mailReporter(deps: MailReporterDeps): MailReporter {
  const send = async (mails: MailMeta[], sides: MailSides, backfill = false) => {
    const reports: InteractionReport[] = []
    const gone: string[] = []
    for (const m of mails) {
      const r = mailInteraction(m, sides)
      if (r) reports.push(r)
      else gone.push(m.id)
    }
    if (reports.length > 0) await deps.ledger.report(reports, backfill ? { backfill: true } : undefined)
    if (gone.length > 0) await deps.ledger.withdraw(gone)
    return { reported: reports.length, withdrawn: gone.length }
  }
  return {
    async reportMail(mails) {
      if (mails.length === 0) return { reported: 0, withdrawn: 0 }
      return send(mails, await loadMailSides(deps.store, deps.memberAddresses))
    },
    async withdrawMail(ids) {
      for (let i = 0; i < ids.length; i += MAIL_LEDGER_BATCH) await deps.ledger.withdraw(ids.slice(i, i + MAIL_LEDGER_BATCH))
    },
    async backfill({ memberUserId }) {
      const sides = await loadMailSides(deps.store, deps.memberAddresses)
      let reported = 0
      for (const box of sides.mailboxes.values()) {
        if (memberUserId !== null && !(box.kind === 'personal' && box.ownerUserId === memberUserId)) continue
        // A member who keeps their mailbox out: nothing of it would be stored, so it is not read.
        if (box.kind === 'personal' && box.ownerUserId !== null && (await deps.ledger.isOptedOut(box.ownerUserId))) continue
        let after: string | null = null
        for (;;) {
          const page = await deps.store.scanMailMeta(box.id, after, MAIL_LEDGER_BATCH)
          if (page.length === 0) break
          reported += (await send(page, sides, true)).reported
          after = page.at(-1)!.id
          if (page.length < MAIL_LEDGER_BATCH) break
        }
      }
      return { mail: reported }
    },
  }
}

export type LedgerLog = (message: string, fields: Record<string, unknown>) => void

const defaultLog: LedgerLog = (message, fields) => console.error(message, fields)

/**
 * The inbox's store, reporting every change of what mail exists to the ledger after the change
 * committed: new mail (received, sent), a move into or out of Spam, a mailbox deleted for good.
 * A ledger failure never undoes the mail: it is logged loudly with ids (never addresses) and
 * interactions.backfill repairs the gap.
 */
export function reportingInboxStore(store: InboxStore, reporter: Pick<MailReporter, 'reportMail' | 'withdrawMail'>, log: LedgerLog = defaultLog): InboxStore {
  const after = async (what: string, ids: string[], run: () => Promise<unknown>) => {
    try {
      await run()
    } catch (err) {
      log(`[inbox] interaction ledger: ${what} failed (interactions.backfill repairs it)`, {
        messageIds: ids.slice(0, 20),
        count: ids.length,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  return {
    ...store,
    async insertMessage(row) {
      await store.insertMessage(row)
      await after('report', [row.id], () => reporter.reportMail([mailMetaOf(row)]))
    },
    async insertReceived(row, attachments) {
      const out = await store.insertReceived(row, attachments)
      if (out.stored) await after('report', [row.id], () => reporter.reportMail([mailMetaOf(row)]))
      return out
    },
    async updateMessage(id, patch) {
      await store.updateMessage(id, patch)
      if (patch.folder === undefined) return
      await after('report', [id], async () => {
        const m = await store.getMessage(id)
        if (m) await reporter.reportMail([mailMetaOf(m)])
      })
    },
    async sortToSpam(id) {
      if (!(await store.sortToSpam(id))) return false
      await after('report', [id], async () => {
        const m = await store.getMessage(id)
        if (m) await reporter.reportMail([mailMetaOf(m)])
      })
      return true
    },
    async deleteMailbox(id) {
      const ids: string[] = []
      for (let afterId: string | null = null; ; ) {
        const page = await store.scanMailMeta(id, afterId, MAIL_LEDGER_BATCH)
        ids.push(...page.map((m) => m.id))
        if (page.length < MAIL_LEDGER_BATCH) break
        afterId = page.at(-1)!.id
      }
      await store.deleteMailbox(id)
      await after('withdraw', ids, () => reporter.withdrawMail(ids))
    },
  }
}
