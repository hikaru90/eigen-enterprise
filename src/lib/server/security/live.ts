import { lookup } from 'node:dns/promises'
import { request } from 'node:http'
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { and, eq, inArray, isNotNull, max } from 'drizzle-orm'
import { building } from '$app/environment'
import type { DomainsList } from '../../../../contracts/sdk/official/published/domains/domains'
import type { SecurityPort } from '$lib/kernel/security-tools'
import type { Locale } from '$lib/paraglide/runtime'
import { companyDb } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { passkey, session, user, userBackupEmail } from '$lib/server/db/auth.schema'
import { userApiKey } from '$lib/server/db/brain.schema'
import { EeClient } from '$lib/server/ee/client'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'
import { CheckUnavailableError, type SecurityKey, type SecurityPerson, type SecuritySources } from './checks'
import { runSecurityChecks, securityInboxItems, securityView, type SecurityDeps } from './service'
import { dbSecurityStore } from './store'

const store = dbSecurityStore(() => companyDb())

/** The checks' own principal for the one registry read they make off-request (domains.list), as the email platform's. */
const CHECKS_CTX = { principal: { id: 'service:security', kind: 'service' as const, roles: ['agent'] }, requestId: 'security-checks' }

async function people(): Promise<SecurityPerson[]> {
  const [users, passkeys, backups, seen] = await Promise.all([
    authDb.select({ id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt }).from(user).where(eq(user.kind, 'human')),
    authDb.selectDistinct({ id: passkey.userId }).from(passkey),
    authDb.select({ id: userBackupEmail.userId }).from(userBackupEmail).where(isNotNull(userBackupEmail.verifiedAt)),
    // A sign-in lasts a year and is refreshed at most once a day while it is used (auth.ts).
    authDb.select({ id: session.userId, at: max(session.updatedAt) }).from(session).groupBy(session.userId),
  ])
  const withPasskey = new Set(passkeys.map((r) => r.id))
  const withBackup = new Set(backups.map((r) => r.id))
  const lastSeen = new Map(seen.map((r) => [r.id, r.at]))
  return users.map((u) => ({
    id: u.id,
    name: u.name.trim() || u.email,
    role: u.role,
    createdAt: u.createdAt,
    hasPasskey: withPasskey.has(u.id),
    hasBackupEmail: withBackup.has(u.id),
    lastSeenAt: lastSeen.get(u.id) ?? null,
  }))
}

/** Everyone's keys (user_api_key is row-level secured per person): names and dates, never the key, its prefix or hash. */
async function keys(): Promise<SecurityKey[]> {
  const [{ createAdminSql }, { drizzle }] = await Promise.all([import('$lib/server/job-queue/admin-db'), import('drizzle-orm/postgres-js')])
  const admin = createAdminSql(1)
  try {
    return await drizzle(admin)
      .select({ id: userApiKey.id, name: userApiKey.name, userId: userApiKey.userId, mcp: userApiKey.mcp, createdAt: userApiKey.createdAt, lastUsedAt: userApiKey.lastUsedAt })
      .from(userApiKey)
      .where(eq(userApiKey.isActive, true))
  } finally {
    await admin.end()
  }
}

const isLoopback = (ip: string) => ip === '::1' || ip.startsWith('127.')

/** Whether the backup bucket's address is this server: loopback, one of its own addresses, or where the console lives. */
export async function endpointOnThisServer(endpoint: string, consoleHost: () => Promise<string>): Promise<boolean> {
  const host = new URL(endpoint).hostname.replace(/^\[|\]$/g, '')
  const addresses = async (name: string) => (isIP(name) ? [name] : (await lookup(name, { all: true })).map((a) => a.address))
  const bucket = await addresses(host)
  const own = Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((i) => i.address))
  if (bucket.some((ip) => isLoopback(ip) || own.includes(ip))) return true
  const console = await addresses(await consoleHost())
  return bucket.some((ip) => console.includes(ip))
}

const HTTP_TIMEOUT_MS = 10_000

/** One plain-http request to the console's own address: does it lead to https? */
export function httpAnswer(host: string, port = 80): Promise<'redirects' | 'plain'> {
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path: '/', method: 'GET', timeout: HTTP_TIMEOUT_MS, headers: { host } }, (res) => {
      res.resume()
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400) {
        const to = res.headers.location
        resolve(to && new URL(to, `http://${host}/`).protocol === 'https:' ? 'redirects' : 'plain')
      } else if (status >= 200 && status < 300) resolve('plain')
      else reject(new CheckUnavailableError(`http://${host}/ answered ${status}`))
    })
    req.on('timeout', () => req.destroy(new CheckUnavailableError(`http://${host}/ did not answer`)))
    req.on('error', reject)
    req.end()
  })
}

export function liveSecuritySources(now: Date, client = new EeClient()): SecuritySources {
  const consoleHost = async () => (await client.status()).settings.consoleHost
  const kernel = async () => (await import('$lib/server/boot')).appKernel()
  return {
    now,
    release: async () => (await import('$lib/server/settings/operations')).liveOperationsPort.releaseStatus(),
    backups: () => client.backups(),
    backupEndpointOnThisServer: (endpoint) => endpointOnThisServer(endpoint, consoleHost),
    recoveryCodePending: async () => (await import('$lib/server/backups/company-key')).recoveryCodePending(),
    people,
    openJoin: async () => (await (await import('$lib/server/members')).openJoinDeps()).store.get(),
    keys,
    domains: async () => (await (await kernel()).registry.execute('domains.list', {}, CHECKS_CTX)) as DomainsList,
    consoleHttp: async () => httpAnswer(await consoleHost()),
    bookingPages: async () => {
      if (!(await (await kernel()).activations.get('calendar'))) return null
      // Calendar's own tables (mod_calendar): read through its port, never the table.
      const { getPort } = await import('$lib/module-host/ports')
      return (await getPort<import('$lib/ports/calendar').CalendarBookingPages>('calendar.booking-pages')).active()
    },
    // The business ledger: a broken chain or a history Cloud witnessed differently (plan/phase-business-ledger.md §4.1).
    ledgers: async () => (await import('$lib/server/ledger/live')).liveLedgerFindings(),
  }
}

const localeOf = async (userId: string): Promise<Locale> => (await import('$lib/server/members/language-db')).memberUiLocale(userId)

export function liveSecurityDeps(): SecurityDeps {
  return {
    store,
    sources: (now) => liveSecuritySources(now),
    admins: async () => {
      const rows = await authDb.select({ id: user.id }).from(user).where(and(inArray(user.role, ['owner', 'admin']), eq(user.kind, 'human')))
      return Promise.all(rows.map(async (r) => ({ id: r.id, locale: await localeOf(r.id) })))
    },
    push: async (userId, payload) => (await import('$lib/server/push/person')).pushToPerson(userId, payload),
    names: async (ids) => {
      if (ids.length === 0) return new Map()
      const rows = await authDb.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids))
      return new Map(rows.map((r) => [r.id, r.name]))
    },
  }
}

export const liveSecurityPort: SecurityPort = {
  status: async (userId) => securityView(liveSecurityDeps(), await localeOf(userId)),
  run: async () => (await runSecurityChecks(liveSecurityDeps(), 'manual')) !== null,
  accept: (id, by, note) => store.accept(id, by, note, new Date()),
  undoAccept: (id, by) => store.undoAccept(id, by, new Date()),
}

/** The bell's security items, for the owner and admins. */
export async function securityInboxSource(userId: string): Promise<InboxSourceItem[]> {
  const [{ getUserRole }, { roleCan }] = await Promise.all([import('$lib/server/auth/user-role'), import('$lib/server/auth/capabilities')])
  if (!roleCan(await getUserRole(userId), 'security.manage')) return []
  return securityInboxItems(await store.announced(), await localeOf(userId))
}

/** Once a day is decided by the last run (security_run), not by this process: an hourly look is enough. */
export const SECURITY_TICK_MS = 60 * 60_000

let started = false

export function startSecurityTicker(): void {
  if (started || building) return
  started = true
  const run = async () => {
    try {
      // domains.list is an official module's tool: before they are loaded every domain check would say "could not check".
      await (await import('$lib/module-host/mount-table')).officialModulesReady()
      const r = await runSecurityChecks(liveSecurityDeps(), 'daily')
      if (r) console.info('[security] daily checks ran', { announced: r.announced })
    } catch (err) {
      console.error('[security] daily checks failed', { message: err instanceof Error ? err.message : String(err) })
    }
  }
  void run()
  const timer = setInterval(() => void run(), SECURITY_TICK_MS)
  if (typeof timer.unref === 'function') timer.unref()
}
