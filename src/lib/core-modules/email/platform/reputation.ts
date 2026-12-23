import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

/**
 * Sender reputation (plan/mail-reputation.md): Amazon SES's bounce and
 * complaint criteria applied to the company's own SES events, per company and
 * per slice (kind of mail, sender, flow / API key), plus Amazon's own verdict.
 * Pure: the service reads the ledger and Amazon's status and applies the result.
 * Numbers only — no addresses, no content (webmail is one slice, S5 privacy).
 */

/** Amazon's published lines (docs 2026-11-27); "watch" for complaints is ours (half the review line). */
export const REPUTATION_THRESHOLDS = {
  bounce: { watch: 0.02, review: 0.05, pause: 0.1 },
  complaint: { watch: 0.0005, review: 0.001, pause: 0.005 },
} as const

/** The representative volume (R1) and the volumes a rate is judged from (R2, R4). */
export const REPUTATION_WINDOW = { days: 30, mails: 2000 } as const
export const REPUTATION_VOLUME = { bounce: 100, complaint: 1000, slice: 50 } as const

export const LEDGER_KINDS = ['send', 'hard_bounce', 'complaint'] as const
export type LedgerKind = (typeof LEDGER_KINDS)[number]

/** One ledger row: a Send (its recipients), a hard bounce or a complaint (how many recipients it names). */
export type LedgerRow = {
  sesMessageId: string
  kind: LedgerKind
  recipients: number
  /** The mail's source (MailSource), or 'webmail' for personal mail. */
  origin: string
  /** The From address; null for webmail. */
  sender: string | null
  /** 'flow:<id>', 'campaign:<id>' or 'api_key:<id>', else null. */
  ref: string | null
}

/** What Amazon itself says (GetAccount / GetTenant), or null when it could not be read yet. */
export type AwsReputation =
  | { mode: 'own'; enforcement: 'HEALTHY' | 'PROBATION' | 'SHUTDOWN'; sendingEnabled: boolean }
  | { mode: 'managed'; sendingStatus: 'ENABLED' | 'REINSTATED' | 'DISABLED' }
  | null

export const REPUTATION_BANDS = ['unjudged', 'healthy', 'watch', 'held', 'paused'] as const
export type ReputationBand = (typeof REPUTATION_BANDS)[number]

export type Rates = {
  recipients: number
  bounces: number
  complaints: number
  bounceRate: number | null
  complaintRate: number | null
}

export type SliceDimension = 'origin' | 'sender' | 'ref'

export type ReputationSlice = Rates & {
  dimension: SliceDimension
  value: string
  band: 'watch' | 'held'
  reasons: string[]
  /** The same reasons as data, for pages to word in the reader's language (reputationReasonText). */
  why: ReputationReason[]
}

export type ReputationState = {
  band: ReputationBand
  /** Every mail but system mail is refused (held or paused). */
  sendingHeld: boolean
  rates: Rates
  reasons: string[]
  /** The same reasons as data, for pages to word in the reader's language (reputationReasonText). */
  why: ReputationReason[]
  aws: AwsReputation
  /** Delivery events reach the box; without them only Amazon's verdict counts. */
  tracking: boolean
  /** Flagged slices (watch or held), worst first. */
  slices: ReputationSlice[]
}

export type SendSlice = { origin: string; sender: string | null; ref: string | null }

/** Whose mail a rate is about. */
type ReasonSubject =
  | { kind: 'recent' }
  | { kind: 'sender'; value: string }
  | { kind: 'flow' }
  | { kind: 'campaign' }
  | { kind: 'api_key' }
  | { kind: 'origin'; value: string }

/**
 * Why the reputation is flagged, as data. `reasons` (English, for tools and the check
 * history) and the Reputation page (the reader's language) both word it with
 * reputationReasonText.
 */
export type ReputationReason =
  | {
      kind: 'bounce_held' | 'bounce_watch' | 'spam_held' | 'spam_watch'
      subject: ReasonSubject
      rate: number
      count: number
      recipients: number
    }
  | {
      kind:
        | 'aws_paused'
        | 'aws_sending_off'
        | 'aws_review'
        | 'managed_paused'
        | 'managed_reinstated'
    }

const pct = (r: number, locale: Locale = 'en') =>
  new Intl.NumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: r < 0.01 ? 2 : 1,
    maximumFractionDigits: r < 0.01 ? 2 : 1,
  }).format(r)

type Words = (inputs?: Record<string, never>, options?: { locale?: Locale }) => string

const ORIGIN_NAME: Record<string, Words> = {
  system: m.email_source_system,
  agent: m.email_source_agent,
  api: m.email_api_doc_title,
  test: m.email_source_test,
  template: m.email_source_template,
  flow: m.email_source_flow,
  double_opt_in: m.email_source_double_opt_in,
  campaign: m.email_source_campaign,
  webmail: m.email_kind_personal_label,
}

function originName(value: string, locale: Locale): string {
  const name = ORIGIN_NAME[value]
  return name ? name({}, { locale }) : value
}

function subjectText(subject: ReasonSubject, locale: Locale): string {
  const o = { locale }
  switch (subject.kind) {
    case 'recent':
      return m.email_reputation_subject_recent({}, o)
    case 'sender':
      return m.email_reputation_subject_sender({ sender: subject.value }, o)
    case 'flow':
      return m.email_reputation_subject_flow({}, o)
    case 'campaign':
      return m.email_reputation_subject_campaign({}, o)
    case 'api_key':
      return m.email_reputation_subject_api_key({}, o)
    case 'origin': {
      const name = originName(subject.value, locale)
      return m.email_reputation_subject_origin({ kind: locale === 'en' ? name.toLowerCase() : name }, o)
    }
  }
}

/** A reason in words, in the given language (English for tools and the stored check history). */
export function reputationReasonText(reason: ReputationReason, locale: Locale): string {
  const o = { locale }
  const T = REPUTATION_THRESHOLDS
  switch (reason.kind) {
    case 'aws_paused':
      return m.email_reputation_reason_aws_paused({}, o)
    case 'aws_sending_off':
      return m.email_reputation_reason_aws_sending_off({}, o)
    case 'aws_review':
      return m.email_reputation_reason_aws_review({}, o)
    case 'managed_paused':
      return m.email_reputation_reason_managed_paused({}, o)
    case 'managed_reinstated':
      return m.email_reputation_reason_managed_reinstated({}, o)
  }
  const p = {
    rate: pct(reason.rate, locale),
    subject: subjectText(reason.subject, locale),
    count: String(reason.count),
    recipients: String(reason.recipients),
  }
  switch (reason.kind) {
    case 'bounce_held':
      return m.email_reputation_reason_bounce_held(
        { ...p, review: pct(T.bounce.review, locale), pause: pct(T.bounce.pause, locale) },
        o,
      )
    case 'bounce_watch':
      return m.email_reputation_reason_bounce_watch({ ...p, watch: pct(T.bounce.watch, locale) }, o)
    case 'spam_held':
      return m.email_reputation_reason_spam_held(
        { ...p, review: pct(T.complaint.review, locale), pause: pct(T.complaint.pause, locale) },
        o,
      )
    case 'spam_watch':
      return m.email_reputation_reason_spam_watch({ ...p, review: pct(T.complaint.review, locale) }, o)
  }
}

const english = (why: ReputationReason[]) => why.map((r) => reputationReasonText(r, 'en'))

function ratesOf(
  sends: Map<string, LedgerRow>,
  events: LedgerRow[],
  include: (send: LedgerRow) => boolean,
): Rates {
  let recipients = 0
  for (const s of sends.values()) if (include(s)) recipients += s.recipients
  let bounces = 0
  let complaints = 0
  for (const e of events) {
    const send = sends.get(e.sesMessageId)
    if (!send || !include(send)) continue
    if (e.kind === 'hard_bounce') bounces += e.recipients
    else complaints += e.recipients
  }
  return {
    recipients,
    bounces,
    complaints,
    bounceRate: recipients > 0 ? bounces / recipients : null,
    complaintRate: recipients > 0 ? complaints / recipients : null,
  }
}

type Judgement = { band: 'unjudged' | 'healthy' | 'watch' | 'held'; why: ReputationReason[] }

/** Rates against the thresholds, each judged only on enough recipients (R2). */
function judge(r: Rates, bounceVolume: number, subject: ReasonSubject): Judgement {
  const T = REPUTATION_THRESHOLDS
  const bounceJudged = r.recipients >= bounceVolume && r.bounceRate !== null
  const complaintJudged = r.recipients >= REPUTATION_VOLUME.complaint && r.complaintRate !== null
  if (!bounceJudged && !complaintJudged) return { band: 'unjudged', why: [] }
  const why: ReputationReason[] = []
  let band: Judgement['band'] = 'healthy'
  const raise = (to: 'watch' | 'held') => {
    if (to === 'held' || band === 'healthy') band = to
  }
  if (bounceJudged) {
    const b = r.bounceRate!
    if (b >= T.bounce.review) {
      raise('held')
      why.push({ kind: 'bounce_held', subject, rate: b, count: r.bounces, recipients: r.recipients })
    } else if (b >= T.bounce.watch) {
      raise('watch')
      why.push({ kind: 'bounce_watch', subject, rate: b, count: r.bounces, recipients: r.recipients })
    }
  }
  if (complaintJudged) {
    const c = r.complaintRate!
    if (c >= T.complaint.review) {
      raise('held')
      why.push({ kind: 'spam_held', subject, rate: c, count: r.complaints, recipients: r.recipients })
    } else if (c >= T.complaint.watch) {
      raise('watch')
      why.push({ kind: 'spam_watch', subject, rate: c, count: r.complaints, recipients: r.recipients })
    }
  }
  return { band, why }
}

/** Amazon's own verdict as a band (null = nothing to add). */
function awsJudgement(
  aws: AwsReputation,
): { band: 'watch' | 'held' | 'paused'; reason: ReputationReason } | null {
  if (!aws) return null
  if (aws.mode === 'own') {
    if (aws.enforcement === 'SHUTDOWN') {
      return { band: 'paused', reason: { kind: 'aws_paused' } }
    }
    if (!aws.sendingEnabled)
      return { band: 'paused', reason: { kind: 'aws_sending_off' } }
    if (aws.enforcement === 'PROBATION') {
      return { band: 'held', reason: { kind: 'aws_review' } }
    }
    return null
  }
  if (aws.sendingStatus === 'DISABLED') {
    return { band: 'paused', reason: { kind: 'managed_paused' } }
  }
  if (aws.sendingStatus === 'REINSTATED') {
    return { band: 'watch', reason: { kind: 'managed_reinstated' } }
  }
  return null
}

const BAND_RANK: Record<ReputationBand, number> = {
  unjudged: 0,
  healthy: 1,
  watch: 2,
  held: 3,
  paused: 4,
}

/** The whole picture from the ledger window (R1) and Amazon's verdict (R3, R4). */
export function evaluateReputation(
  rows: LedgerRow[],
  aws: AwsReputation,
  opts: { tracking?: boolean } = {},
): ReputationState {
  const sends = new Map<string, LedgerRow>()
  const events: LedgerRow[] = []
  for (const r of rows) {
    if (r.kind === 'send') sends.set(r.sesMessageId, r)
    else events.push(r)
  }
  const rates = ratesOf(sends, events, () => true)
  const own = judge(rates, REPUTATION_VOLUME.bounce, { kind: 'recent' })
  const amazon = awsJudgement(aws)
  let band: ReputationBand = own.band
  const why = [...own.why]
  if (amazon) {
    if (BAND_RANK[amazon.band] > BAND_RANK[band]) band = amazon.band
    why.unshift(amazon.reason)
  }

  const slices: ReputationSlice[] = []
  const seen = new Set<string>()
  for (const s of sends.values()) {
    for (const [dimension, value] of [
      ['origin', s.origin],
      ['sender', s.sender],
      ['ref', s.ref],
    ] as [SliceDimension, string | null][]) {
      if (!value || seen.has(`${dimension}\u0000${value}`)) continue
      seen.add(`${dimension}\u0000${value}`)
      const r = ratesOf(sends, events, (x) => x[dimension] === value)
      const j = judge(r, REPUTATION_VOLUME.slice, sliceSubject(dimension, value))
      if (j.band === 'watch' || j.band === 'held')
        slices.push({ ...r, dimension, value, band: j.band, reasons: english(j.why), why: j.why })
    }
  }
  slices.sort((a, b) =>
    a.band === b.band ? (b.bounceRate ?? 0) - (a.bounceRate ?? 0) : a.band === 'held' ? -1 : 1,
  )

  return {
    band,
    sendingHeld: band === 'held' || band === 'paused',
    rates,
    reasons: english(why),
    why,
    aws,
    tracking: opts.tracking ?? true,
    slices,
  }
}

function sliceSubject(dimension: SliceDimension, value: string): ReasonSubject {
  if (dimension === 'sender') return { kind: 'sender', value }
  if (dimension === 'ref')
    return value.startsWith('flow:')
      ? { kind: 'flow' }
      : value.startsWith('campaign:')
        ? { kind: 'campaign' }
        : { kind: 'api_key' }
  return { kind: 'origin', value }
}

/** A slice in a person's words ("Flow", "hello@acme.com", "API key"); English for tools, `locale` for pages. */
export function sliceLabel(dimension: SliceDimension, value: string, locale: Locale = 'en'): string {
  if (dimension === 'sender') return value
  if (dimension === 'ref')
    return value.startsWith('flow:')
      ? m.email_source_flow({}, { locale })
      : value.startsWith('campaign:')
        ? m.email_source_campaign({}, { locale })
        : m.email_reputation_slice_api_key({}, { locale })
  return originName(value, locale)
}

function heldSliceMessage(dimension: SliceDimension, value: string, reason: string): string {
  const who =
    dimension === 'ref'
      ? value.startsWith('flow:')
        ? 'This flow’s mail is on hold'
        : value.startsWith('campaign:')
          ? 'This campaign’s mail is on hold'
          : 'Mail sent with this API key is on hold'
      : dimension === 'sender'
        ? `Mail from ${value} is on hold`
        : `${originName(value, 'en')} is on hold`
  return `${who}: ${reason} Clean the list it goes to, then an admin resumes sending under Email settings › Reputation.`
}

/**
 * Why this mail may not go out now (R5), or null. System mail (sign-in codes,
 * invites) always goes; Amazon refuses it itself when it paused the account.
 */
export function reputationRefusal(state: ReputationState, send: SendSlice): string | null {
  if (send.origin === 'system') return null
  if (state.sendingHeld) {
    const why = state.reasons[0] ?? 'Your sender reputation is below Amazon’s criteria.'
    if (state.band === 'paused') return why
    return `Sending is on hold to protect your sender reputation: ${why} Clean the list it went to, then an admin resumes sending under Email settings › Reputation.`
  }
  // Most specific first: the flow, campaign or API key, then the sender, then the kind of mail.
  for (const dimension of ['ref', 'sender', 'origin'] as const) {
    const value = send[dimension]
    if (!value) continue
    const slice = state.slices.find(
      (s) => s.band === 'held' && s.dimension === dimension && s.value === value,
    )
    if (slice) return heldSliceMessage(dimension, value, slice.reasons[0] ?? '')
  }
  return null
}
