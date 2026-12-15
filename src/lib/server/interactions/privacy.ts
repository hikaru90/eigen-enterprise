import type { InteractionKeySummary, InteractionPage, InteractionSummary } from './types'
import { normalizeInteractionAddress } from './types'

/**
 * Privacy mode on the interaction ledger's reads (interactions.list / interactions.summary): a
 * member hidden from the viewer ($lib/server/privacy) is not shown as having talked to anyone, and
 * their addresses are no one's participant. Concretely:
 *
 * - an interaction on their side (their `memberUserId`) is left out of the list;
 * - their addresses (sign-in address, their personal mailboxes' addresses) are dropped from every
 *   other interaction's participants, and asking for one of them reads as asking for nothing;
 * - in a summary they are not among the members who know someone. The totals stay: they count the
 *   company's exchanges with that address and name no one (an observation about the company);
 * - a summary by key (addresses and domains, summaryOf) matches none of their addresses: a hidden
 *   address in a key is dropped, and a domain covers every address at it but theirs.
 *
 * Structure only: the hidden set is exact ids and exact addresses, never a guess at who someone is.
 * Official modules read the ledger through the SDK and mask with `ctx.privacy` themselves, as every
 * other SDK read of people.
 */
export type InteractionsPrivacy = {
  isHiddenMember(userId: string): boolean
  /** A normalized address (normalizeInteractionAddress). */
  isHiddenAddress(address: string): boolean
  /** Every hidden address, normalized: a summary by key or domain matches none of them (summaryOf's `excludeAddresses`). */
  readonly hiddenAddresses: readonly string[]
}

/** Privacy mode off, or no one hidden from this viewer: every read as stored. */
export const INTERACTIONS_PRIVACY_OFF: InteractionsPrivacy = {
  isHiddenMember: () => false,
  isHiddenAddress: () => false,
  hiddenAddresses: [],
}

export function interactionsPrivacy(hiddenUserIds: Iterable<string>, hiddenAddresses: Iterable<string>): InteractionsPrivacy {
  const users = new Set(hiddenUserIds)
  const addresses = new Set<string>()
  for (const raw of hiddenAddresses) {
    const n = normalizeInteractionAddress(raw)
    if (n !== null) addresses.add(n)
  }
  if (users.size === 0 && addresses.size === 0) return INTERACTIONS_PRIVACY_OFF
  return { isHiddenMember: (id) => users.has(id), isHiddenAddress: (a) => addresses.has(a), hiddenAddresses: [...addresses] }
}

/** The asked addresses the viewer may ask about: a hidden member's address is not one of them. */
export function visibleQueryAddresses(p: InteractionsPrivacy, addresses: readonly string[]): string[] {
  return addresses.filter((raw) => {
    const n = normalizeInteractionAddress(raw)
    return n === null || !p.isHiddenAddress(n)
  })
}

export function maskInteractionPage(p: InteractionsPrivacy, page: InteractionPage): InteractionPage {
  return {
    items: page.items
      .filter((i) => i.memberUserId === null || !p.isHiddenMember(i.memberUserId))
      .map((i) => ({ ...i, participants: i.participants.filter((x) => !p.isHiddenAddress(x.address)) })),
    next: page.next,
  }
}

export function maskInteractionSummaries(p: InteractionsPrivacy, rows: readonly InteractionSummary[]): InteractionSummary[] {
  return rows
    .filter((s) => !p.isHiddenAddress(s.address))
    .map((s) => ({ ...s, members: s.members.filter((m) => !p.isHiddenMember(m.memberUserId)) }))
}

/** Per key (summaryOf): the hidden members are not among who knows them; the key's totals stay. */
export function maskInteractionKeySummaries(p: InteractionsPrivacy, rows: readonly InteractionKeySummary[]): InteractionKeySummary[] {
  return rows.map((s) => ({ ...s, members: s.members.filter((m) => !p.isHiddenMember(m.memberUserId)) }))
}
