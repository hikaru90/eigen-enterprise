import type { DomainsList, HostView, ObservedRecord } from '../../../../contracts/sdk/official/published/domains/domains'
import type { ReleaseStatus } from '$lib/kernel/operations-tools'
import { SECURITY_CHECKS, type OpenStatus, type SecurityCheckId, type SecurityStatus } from '$lib/security/types'
import type { BackupStatus } from '$lib/server/ee/client'

/**
 * The security checks: structure over data the app already has, no model, nothing is attacked or
 * scanned. A check answers a code + numbers (the sentences are in ./text.ts), null when it does
 * not apply to this install, and throws when its source cannot be read: that becomes `unknown`.
 * Nothing secret goes in: people, key names, host names and dates only.
 */

const DAY = 24 * 60 * 60_000
export const UNUSED_DAYS = 90
export const INACTIVE_DAYS = 90
/** Caddy renews about 30 days before the end: below this, renewing is not working. */
export const CERT_SOON_DAYS = 14
/** Without a good backup for longer than this a missed night becomes critical. */
export const BACKUP_STALE_DAYS = 7
const MANY_ADMINS = 4
export const CHECK_TIMEOUT_MS = 60_000

export type CheckItem = {
  /** Stable: an accepted finding stays accepted only while no new key appears. */
  key: string
  label: string
  /** What `at` means, or the item's own state (./text.ts words it). */
  code?: 'last_seen' | 'last_used' | 'never_used' | 'valid_until' | 'cert_expired' | 'cert_failing' | 'cert_pending' | 'dns_missing' | 'dns_wrong'
  at?: string
  status?: OpenStatus
}

export type CheckResult = {
  id: SecurityCheckId
  status: SecurityStatus
  code: string
  params: Record<string, string | number>
  items: CheckItem[]
}

type Answer = Omit<CheckResult, 'id' | 'items' | 'params'> & Partial<Pick<CheckResult, 'items' | 'params'>>

export type SecurityPerson = {
  id: string
  name: string
  role: 'owner' | 'admin' | 'member'
  createdAt: Date
  hasPasskey: boolean
  hasBackupEmail: boolean
  /** The newest refresh of one of their sign-ins (at most a day behind); null = signed in nowhere. */
  lastSeenAt: Date | null
}
export type SecurityKey = { id: string; name: string; userId: string; mcp: boolean; createdAt: Date; lastUsedAt: Date | null }

export type SecuritySources = {
  now: Date
  release(): Promise<ReleaseStatus>
  backups(): Promise<BackupStatus>
  backupEndpointOnThisServer(endpoint: string): Promise<boolean>
  recoveryCodePending(): Promise<boolean>
  people(): Promise<SecurityPerson[]>
  openJoin(): Promise<boolean>
  keys(): Promise<SecurityKey[]>
  domains(): Promise<DomainsList>
  /** What the console answers on plain http. */
  consoleHttp(): Promise<'redirects' | 'plain'>
  /** The switched-on booking pages; null while the calendar is off. */
  bookingPages(): Promise<Array<{ id: string; title: string; slug: string }> | null>
  /** What is wrong with the business ledger (ledger/witness-run.ts ledgerFindings); null while no ledger has an event. */
  ledgers(): Promise<Array<{ ledger: string; seq: number; reason: 'chain' | 'witness' }> | null>
}

export class CheckUnavailableError extends Error {}

const ok = (code = 'ok', rest: Partial<Answer> = {}): Answer => ({ status: 'ok', code, ...rest })
const worst = (items: readonly CheckItem[]): OpenStatus => (items.some((i) => i.status === 'critical') ? 'critical' : 'attention')

/** Findings win; without one, anything that could not be read keeps the check from being ok. */
function fromItems(items: CheckItem[], unread: string | null): Answer {
  if (items.length > 0) return { status: worst(items), code: 'found', params: { count: items.length }, items }
  if (unread) throw new CheckUnavailableError(unread)
  return ok()
}

const isAdmin = (p: SecurityPerson) => p.role !== 'member'
const person = (p: SecurityPerson): CheckItem => ({ key: p.id, label: p.name })
const version = (release: string) => /^eigenenterprise-(\d+\.\d+\.\d+)-/.exec(release)?.[1] ?? release

/** The hosts as the server knows them; a list without the server's half says nothing about hosts. */
async function servedHosts(s: SecuritySources): Promise<HostView[]> {
  const list = await s.domains()
  if (!list.managed || list.errors.some((e) => e.source === 'server')) throw new CheckUnavailableError('the server could not list its hosts')
  return list.domains.flatMap((d) => d.hosts)
}

function recordItem(host: string, records: readonly ObservedRecord[]): CheckItem | null {
  const bad = records.find((r) => r.status === 'missing') ?? records.find((r) => r.status === 'wrong')
  return bad ? { key: `${host}:${bad.status}`, label: host, code: bad.status === 'missing' ? 'dns_missing' : 'dns_wrong', status: 'attention' } : null
}

async function mailRecords(s: SecuritySources, purpose: string, withoutRecord: 'fine' | 'unread'): Promise<Answer | null> {
  const list = await s.domains()
  if (list.errors.some((e) => e.source === 'mail')) throw new CheckUnavailableError('the mail domains could not be listed')
  const hosts = list.domains.flatMap((d) => d.hosts).filter((h) => h.email !== null)
  if (hosts.length === 0) return null
  const items: CheckItem[] = []
  let unread: string | null = null
  for (const h of hosts) {
    const records = h.records.filter((r) => r.purpose === purpose)
    const bad = recordItem(h.host, records)
    if (bad) items.push(bad)
    else if (records.some((r) => r.status === 'lookup_failed')) unread = `DNS lookup failed for ${h.host}`
    // No record to compare: fine only where none is needed, or Amazon has verified the domain's own key.
    else if (records.length === 0 && withoutRecord === 'unread' && !(purpose === 'mail_dkim' && h.email!.sending)) unread = `no ${purpose} record to compare for ${h.host}`
  }
  return fromItems(items, unread)
}

const CHECKS: Record<SecurityCheckId, (s: SecuritySources) => Promise<Answer | null>> = {
  updates_available: async (s) => {
    const r = await s.release()
    if (r.managed) return null // the hosting provider updates it
    if (!r.latest) throw new CheckUnavailableError('the newest release could not be looked up')
    if (r.latest.state === 'newer' || r.latest.state === 'rebuild') {
      return { status: 'attention', code: 'found', params: { version: r.latest.version }, items: [{ key: r.latest.release, label: r.latest.version }] }
    }
    return ok('ok', { params: { version: r.installed?.version ?? r.latest.version } })
  },
  updates_failed: async (s) => {
    const r = await s.release()
    if (r.managed) return null
    const o = r.lastOutcome
    if (!o || o.ok) return ok()
    return { status: 'attention', code: o.rolledBack ? 'rolled_back' : 'found', params: { version: version(o.release) }, items: [{ key: o.release, label: version(o.release) }] }
  },
  backups_recent: async (s) => {
    const b = await s.backups()
    if (!b.configured) return { status: 'critical', code: 'unconfigured' }
    const h = b.health
    const last =
      h.state === 'ok' || h.state === 'missing'
        ? h.lastSuccessAt
        : (b.runs
            .filter((r) => r.status === 'succeeded' && r.endedAt)
            .map((r) => r.endedAt!)
            .sort()
            .at(-1) ?? null)
    // Set up less than a day and a bit ago: its first night is still to come.
    if (!last && h.state !== 'failed' && b.configuredAt && s.now.getTime() - Date.parse(b.configuredAt) < 26 * 60 * 60_000) return { status: 'attention', code: 'first_pending' }
    if (!last) return { status: 'critical', code: 'never' }
    const params = { date: last }
    if (s.now.getTime() - Date.parse(last) > BACKUP_STALE_DAYS * DAY) return { status: 'critical', code: 'stale', params }
    return h.state === 'failed' || h.state === 'missing' ? { status: 'attention', code: 'late', params } : ok('ok', { params })
  },
  backups_offsite: async (s) => {
    const b = await s.backups()
    if (!b.configured) return null
    if (!b.target) throw new CheckUnavailableError('ee named no backup target')
    return (await s.backupEndpointOnThisServer(b.target.endpoint)) ? { status: 'attention', code: 'found' } : ok()
  },
  recovery_code: async (s) => {
    if (!(await s.backups()).configured) return null
    return (await s.recoveryCodePending()) ? { status: 'attention', code: 'found' } : ok()
  },
  members_sign_in: async (s) =>
    fromItems(
      (await s.people()).filter((p) => !p.hasPasskey && !p.hasBackupEmail).map((p) => ({ ...person(p), status: 'attention' as const })),
      null,
    ),
  members_admins: async (s) => {
    const people = await s.people()
    const admins = people.filter(isAdmin)
    if (admins.length === 0) throw new CheckUnavailableError('the company has no owner yet')
    if (admins.length === 1 && people.length > 1) return { status: 'attention', code: 'only_one', items: admins.map(person) }
    if (admins.length >= MANY_ADMINS && admins.length * 2 > people.length) {
      return { status: 'attention', code: 'many', params: { count: admins.length, total: people.length }, items: admins.map(person) }
    }
    return ok('ok', { params: { count: admins.length } })
  },
  members_open_join: async (s) => ((await s.openJoin()) ? { status: 'attention', code: 'found' } : ok()),
  members_inactive_admins: async (s) => {
    const before = s.now.getTime() - INACTIVE_DAYS * DAY
    const old = (await s.people()).filter((p) => isAdmin(p) && p.createdAt.getTime() < before)
    const items = old
      .filter((p) => p.lastSeenAt !== null && p.lastSeenAt.getTime() < before)
      .map((p): CheckItem => ({ ...person(p), code: 'last_seen', at: p.lastSeenAt!.toISOString(), status: 'attention' }))
    // Signing out deletes the sign-in, and with it when they were last here.
    return fromItems(items, old.some((p) => p.lastSeenAt === null) ? 'an admin is signed in nowhere, so their last visit is not known' : null)
  },
  keys_unused: async (s) => {
    const [keys, people] = await Promise.all([s.keys(), s.people()])
    const before = s.now.getTime() - UNUSED_DAYS * DAY
    return fromItems(
      keys
        .filter((k) => (k.lastUsedAt ?? k.createdAt).getTime() < before)
        .map((k) => ({ ...keyItem(k, people), status: 'attention' as const })),
      null,
    )
  },
  keys_admin: async (s) => {
    const [keys, people] = await Promise.all([s.keys(), s.people()])
    const admins = new Set(people.filter(isAdmin).map((p) => p.id))
    return fromItems(
      keys.filter((k) => k.mcp && admins.has(k.userId)).map((k) => ({ ...keyItem(k, people), status: 'attention' as const })),
      null,
    )
  },
  console_https: async (s) => ((await s.consoleHttp()) === 'plain' ? { status: 'critical', code: 'found' } : ok()),
  certificates: async (s) => {
    const items: CheckItem[] = []
    let unread: string | null = null
    for (const h of await servedHosts(s)) {
      const c = h.certificate
      if (!c) {
        if (h.shows.kind !== 'nothing') unread = `no certificate state for ${h.host}`
        continue
      }
      const item = (code: CheckItem['code'], status: OpenStatus, at?: string) =>
        items.push({ key: `${h.host}:${code}`, label: h.host, code, status, ...(at ? { at } : {}) })
      const end = c.notAfter ? Date.parse(c.notAfter) : null
      if (c.state === 'failing') item('cert_failing', h.shows.kind === 'console' ? 'critical' : 'attention')
      else if (c.state === 'pending') item('cert_pending', 'attention')
      else if (end === null) unread = `ee does not know when the certificate of ${h.host} ends`
      else if (end <= s.now.getTime()) item('cert_expired', 'critical', c.notAfter!)
      else if (end - s.now.getTime() < CERT_SOON_DAYS * DAY) item('valid_until', 'attention', c.notAfter!)
    }
    return fromItems(items, unread)
  },
  domains_dns: async (s) => {
    const items: CheckItem[] = []
    let unread: string | null = null
    for (const h of await servedHosts(s)) {
      const records = h.records.filter((r) => r.purpose === 'web' || r.purpose === 'calls')
      const bad = recordItem(h.host, records)
      if (bad) items.push(bad)
      else if (records.some((r) => r.status === 'lookup_failed')) unread = `DNS lookup failed for ${h.host}`
    }
    return fromItems(items, unread)
  },
  // Amazon's own MAIL FROM needs no SPF record of the company's.
  mail_spf: (s) => mailRecords(s, 'mail_spf', 'fine'),
  mail_dkim: (s) => mailRecords(s, 'mail_dkim', 'unread'),
  mail_dmarc: (s) => mailRecords(s, 'mail_dmarc', 'unread'),
  public_sites: async (s) => {
    const hosts = (await servedHosts(s)).filter((h) => h.shows.kind === 'site' || h.shows.kind === 'app')
    return ok(hosts.length ? 'listed' : 'ok', { params: { count: hosts.length }, items: hosts.map((h) => ({ key: h.host, label: h.host })) })
  },
  public_booking: async (s) => {
    const pages = await s.bookingPages()
    if (!pages) return null
    return ok(pages.length ? 'listed' : 'ok', { params: { count: pages.length }, items: pages.map((p) => ({ key: p.id, label: `${p.title} (/book/${p.slug})` })) })
  },
  // The business ledger (plan/phase-business-ledger.md §4.1): a broken chain or a history Cloud witnessed differently.
  ledger_intact: async (s) => {
    const found = await s.ledgers()
    if (found === null) return null
    return fromItems(
      found.map((f) => ({ key: `${f.ledger}:${f.seq}:${f.reason}`, label: `${f.ledger} #${f.seq}`, status: 'critical' as const })),
      null,
    )
  },
}

function keyItem(k: SecurityKey, people: readonly SecurityPerson[]): CheckItem {
  const owner = people.find((p) => p.id === k.userId)
  return {
    key: k.id,
    label: owner ? `${k.name} (${owner.name})` : k.name,
    ...(k.lastUsedAt ? { code: 'last_used' as const, at: k.lastUsedAt.toISOString() } : { code: 'never_used' as const }),
  }
}

/** Each source is read once per run, whoever asks first. */
function readOnce(s: SecuritySources): SecuritySources {
  const once = <T>(read: () => Promise<T>) => {
    let p: Promise<T> | undefined
    return () => (p ??= read())
  }
  return {
    now: s.now,
    release: once(() => s.release()),
    backups: once(() => s.backups()),
    backupEndpointOnThisServer: (endpoint) => s.backupEndpointOnThisServer(endpoint),
    recoveryCodePending: once(() => s.recoveryCodePending()),
    people: once(() => s.people()),
    openJoin: once(() => s.openJoin()),
    keys: once(() => s.keys()),
    domains: once(() => s.domains()),
    consoleHttp: once(() => s.consoleHttp()),
    bookingPages: once(() => s.bookingPages()),
    ledgers: once(() => s.ledgers()),
  }
}

async function within<T>(ms: number, run: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      run,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CheckUnavailableError(`no answer within ${ms} ms`)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export type CheckRun = {
  results: CheckResult[]
  /** Why a check is `unknown`, for the server log only (an error text may name more than the page should). */
  failures: Array<{ id: SecurityCheckId; message: string }>
}

/** Runs every check; one that does not apply is left out, one that fails is `unknown`. */
export async function runChecks(sources: SecuritySources, timeoutMs = CHECK_TIMEOUT_MS): Promise<CheckRun> {
  const s = readOnce(sources)
  const failures: CheckRun['failures'] = []
  const results = await Promise.all(
    SECURITY_CHECKS.map(async (id): Promise<CheckResult | null> => {
      try {
        const a = await within(timeoutMs, CHECKS[id](s))
        return a && { id, params: {}, items: [], ...a }
      } catch (err) {
        failures.push({ id, message: err instanceof Error ? err.message : String(err) })
        return { id, status: 'unknown', code: 'unknown', params: {}, items: [] }
      }
    }),
  )
  return { results: results.filter((r) => r !== null), failures }
}
