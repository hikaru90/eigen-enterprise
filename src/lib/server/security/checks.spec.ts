import { describe, expect, it, vi } from 'vitest'
import { SECURITY_CHECKS, type SecurityCheckId } from '$lib/security/types'
import { runChecks, type CheckResult, type SecurityKey, type SecuritySources } from './checks'
import { backups, daysAgo, domains, fineSources, host, NOW, person, record } from './test-fixtures'
import { checkText } from './text'

async function check(id: SecurityCheckId, over: Partial<SecuritySources> = {}): Promise<CheckResult | undefined> {
  const r = (await runChecks(fineSources(over))).results.find((x) => x.id === id)
  // Whatever a check answers has its sentence, in both languages, with every parameter filled in.
  if (r) for (const locale of ['en', 'de'] as const) expect(JSON.stringify(checkText({ checkId: r.id, openStatus: null, ...r }, locale))).not.toMatch(/undefined|Invalid|\{\w+\}/)
  return r
}
const release = async (over: object) => ({ ...(await fineSources().release()), ...over })
const key = (id: string, userId: string, over: Partial<SecurityKey> = {}): SecurityKey => ({ id, name: `key ${id}`, userId, mcp: true, createdAt: daysAgo(200), lastUsedAt: daysAgo(2), ...over })

describe('runChecks', () => {
  it('an install in order is ok everywhere; checks that do not apply are left out', async () => {
    const { results, failures } = await runChecks(fineSources())
    expect(failures).toEqual([])
    expect(results.every((r) => r.status === 'ok')).toBe(true)
    // No mail domain: nothing to say about SPF, DKIM and DMARC.
    expect(results.map((r) => r.id)).toEqual(SECURITY_CHECKS.filter((id) => !id.startsWith('mail_')))
  })

  it('a source that fails makes its checks unknown, never ok, and the rest still run', async () => {
    const down = async () => Promise.reject(new Error('secret=abc'))
    const { results, failures } = await runChecks(fineSources({ backups: down, domains: down }))
    const unknown = results.filter((r) => r.status === 'unknown').map((r) => r.id)
    expect(unknown).toEqual(['backups_recent', 'backups_offsite', 'recovery_code', 'certificates', 'domains_dns', 'mail_spf', 'mail_dkim', 'mail_dmarc', 'public_sites'])
    expect(failures).toHaveLength(unknown.length)
    expect(results.find((r) => r.id === 'members_admins')!.status).toBe('ok')
    // The reason goes to the server log, not into the result.
    expect(JSON.stringify(results)).not.toContain('secret=abc')
  })

  it('reads each source once, and a source that never answers ends as unknown', async () => {
    const people = vi.fn(fineSources().people)
    const { results } = await runChecks(fineSources({ people, consoleHttp: () => new Promise(() => {}) }), 20)
    expect(people).toHaveBeenCalledTimes(1)
    expect(results.find((r) => r.id === 'console_https')!.status).toBe('unknown')
  })
})

describe('updates', () => {
  it('a newer release needs attention; a lookup that failed is unknown; a box its host updates has no check', async () => {
    const newer = { release: 'eigenenterprise-0.5.68-0123456789ab', version: '0.5.68', state: 'newer', notes: null }
    expect(await check('updates_available', { release: () => release({ latest: newer }) as never })).toMatchObject({ status: 'attention', params: { version: '0.5.68' } })
    expect(await check('updates_available', { release: () => release({ latest: null, latestError: 'x' }) as never })).toMatchObject({ status: 'unknown' })
    expect(await check('updates_available', { release: () => release({ managed: true, latest: null }) as never })).toBeUndefined()
  })
  it('a failed or rolled back update needs attention', async () => {
    const o = { release: 'eigenenterprise-0.5.68-0123456789ab', from: null, step: 'installing', ok: false, reason: 'r', rolledBack: false }
    expect(await check('updates_failed', { release: () => release({ lastOutcome: o }) as never })).toMatchObject({ status: 'attention', code: 'found', params: { version: '0.5.68' } })
    expect(await check('updates_failed', { release: () => release({ lastOutcome: { ...o, rolledBack: true } }) as never })).toMatchObject({ code: 'rolled_back' })
  })
})

describe('backups', () => {
  const recent = (b: Parameters<typeof backups>[0]) => check('backups_recent', { backups: async () => backups(b) })
  it('none set up, none ever good and none for a week are critical', async () => {
    expect(await recent({ configured: false, target: null, health: { state: 'unconfigured' } })).toMatchObject({ status: 'critical', code: 'unconfigured' })
    expect(await recent({ health: { state: 'missing', lastSuccessAt: null, message: '' } })).toMatchObject({ status: 'critical', code: 'never' })
    expect(await recent({ health: { state: 'missing', lastSuccessAt: daysAgo(8).toISOString(), message: '' } })).toMatchObject({ status: 'critical', code: 'stale' })
  })
  it('one failed night with a good one just before needs attention; the first night still to come too', async () => {
    const runs = [{ status: 'succeeded', endedAt: daysAgo(2).toISOString() }] as never
    expect(await recent({ health: { state: 'failed', at: NOW.toISOString(), error: 'e' }, runs })).toMatchObject({ status: 'attention', code: 'late', params: { date: daysAgo(2).toISOString() } })
    expect(await recent({ configuredAt: NOW.toISOString(), health: { state: 'missing', lastSuccessAt: null, message: '' } })).toMatchObject({ status: 'attention', code: 'first_pending' })
    expect(await recent({ health: { state: 'running', since: NOW.toISOString() }, runs })).toMatchObject({ status: 'ok' })
  })
  it('on this same server, or a recovery code nobody saw', async () => {
    expect(await check('backups_offsite', { backupEndpointOnThisServer: async () => true })).toMatchObject({ status: 'attention' })
    expect(await check('recovery_code', { recoveryCodePending: async () => true })).toMatchObject({ status: 'attention' })
    expect(await check('recovery_code', { backups: async () => backups({ configured: false }) })).toBeUndefined()
  })
})

describe('members', () => {
  const people = (...p: ReturnType<typeof person>[]) => ({ people: async () => p })
  it('names people with neither a passkey nor a backup email', async () => {
    const r = await check('members_sign_in', people(person('ana', 'owner'), person('ben', 'admin', { hasPasskey: false, hasBackupEmail: true }), person('cy', 'member', { hasPasskey: false })))
    expect(r).toMatchObject({ status: 'attention', params: { count: 1 }, items: [{ key: 'cy', label: 'CY' }] })
  })
  it('one admin in a team, or most of a team as admins; a company of one is fine', async () => {
    expect(await check('members_admins', people(person('ana', 'owner'), person('cy', 'member')))).toMatchObject({ code: 'only_one', status: 'attention' })
    expect(await check('members_admins', people(person('ana', 'owner')))).toMatchObject({ status: 'ok' })
    const many = ['b', 'c', 'd'].map((id) => person(id, 'admin'))
    expect(await check('members_admins', people(person('ana', 'owner'), ...many, person('e', 'member')))).toMatchObject({ code: 'many', params: { count: 4, total: 5 } })
  })
  it('open join on', async () => {
    expect(await check('members_open_join', { openJoin: async () => true })).toMatchObject({ status: 'attention' })
  })
  it('admins not here for 90 days; one who is signed in nowhere is unknown; members and new admins do not count', async () => {
    const away = { lastSeenAt: daysAgo(91) }
    expect(await check('members_inactive_admins', people(person('ana', 'owner'), person('ben', 'admin', away), person('cy', 'member', away)))).toMatchObject({
      status: 'attention',
      items: [{ key: 'ben', code: 'last_seen' }],
    })
    expect(await check('members_inactive_admins', people(person('ana', 'owner', { lastSeenAt: null })))).toMatchObject({ status: 'unknown' })
    expect(await check('members_inactive_admins', people(person('ana', 'owner', { lastSeenAt: null, createdAt: daysAgo(3) })))).toMatchObject({ status: 'ok' })
  })
})

describe('API keys', () => {
  it('unused for 90 days, counted from the last use or from when it was made', async () => {
    const r = await check('keys_unused', { keys: async () => [key('a', 'ana'), key('b', 'ana', { lastUsedAt: daysAgo(91) }), key('c', 'cy', { lastUsedAt: null }), key('d', 'cy', { lastUsedAt: null, createdAt: daysAgo(5) })] })
    expect(r).toMatchObject({ status: 'attention', items: [{ key: 'b', label: 'key b (ANA)', code: 'last_used' }, { key: 'c', code: 'never_used' }] })
  })
  it('agent keys of the owner and admins; a mail-only key or a member’s is not one', async () => {
    const r = await check('keys_admin', { keys: async () => [key('a', 'ana'), key('b', 'ben', { mcp: false }), key('c', 'cy')] })
    expect(r!.items.map((i) => i.key)).toEqual(['a'])
  })
})

describe('addresses', () => {
  const hosts = (...h: ReturnType<typeof host>[]) => ({ domains: async () => domains(h) })
  const cert = (state: 'issued' | 'pending' | 'failing', notAfter: Date | null) => ({ certificate: { host: 'h', state, lastError: 'x', nextRetryAt: null, notAfter: notAfter?.toISOString() ?? null } })
  it('the app answering without encryption is critical', async () => {
    expect(await check('console_https', { consoleHttp: async () => 'plain' })).toMatchObject({ status: 'critical' })
  })
  it('certificates: expired and the app’s own failing are critical, the others need attention', async () => {
    const app = { shows: { kind: 'app' as const, app: 'shop' } }
    const r = await check('certificates', hosts(host('a.test', cert('issued', daysAgo(1))), host('b.test', cert('failing', null)), host('c.test', { ...app, ...cert('failing', null) }), host('d.test', cert('issued', daysAgo(-5))), host('e.test', cert('pending', null)), host('f.test')))
    expect(r!.status).toBe('critical')
    expect(r!.items.map((i) => [i.key, i.status])).toEqual([
      ['a.test:cert_expired', 'critical'],
      ['b.test:cert_failing', 'critical'],
      ['c.test:cert_failing', 'attention'],
      ['d.test:valid_until', 'attention'],
      ['e.test:cert_pending', 'attention'],
    ])
    expect(await check('certificates', hosts(host('a.test', cert('issued', null))))).toMatchObject({ status: 'unknown' })
  })
  it('DNS: missing and wrong are findings, a failed lookup alone is unknown', async () => {
    const web = (s: 'ok' | 'missing' | 'wrong' | 'lookup_failed') => ({ records: [record('web', s)] })
    expect(await check('domains_dns', hosts(host('a.test', web('wrong')), host('b.test', web('lookup_failed'))))).toMatchObject({ status: 'attention', params: { count: 1 } })
    expect(await check('domains_dns', hosts(host('b.test', web('lookup_failed'))))).toMatchObject({ status: 'unknown' })
  })
  it('a list without the server’s half says nothing about hosts', async () => {
    for (const over of [{ managed: false }, { errors: [{ source: 'server' }] as never }]) {
      expect(await check('certificates', { domains: async () => domains([], over) })).toMatchObject({ status: 'unknown' })
      expect(await check('public_sites', { domains: async () => domains([], over) })).toMatchObject({ status: 'unknown' })
    }
  })
  it('mail domains: SPF, DKIM and DMARC each on their own', async () => {
    const mail = host('acme.test', { email: { sending: true, receiving: false }, records: [record('mail_spf', 'ok'), record('mail_dkim', 'missing')] })
    expect(await check('mail_spf', hosts(mail))).toMatchObject({ status: 'ok' })
    expect(await check('mail_dkim', hosts(mail))).toMatchObject({ status: 'attention', items: [{ code: 'dns_missing' }] })
    expect(await check('mail_dmarc', hosts(mail))).toMatchObject({ status: 'unknown' })
    // Adopted at Amazon with a key the app never sees: verified there.
    expect(await check('mail_dkim', hosts({ ...mail, records: [] }))).toMatchObject({ status: 'ok' })
    expect(await check('mail_dkim', hosts({ ...mail, records: [], email: { sending: false, receiving: false } }))).toMatchObject({ status: 'unknown' })
  })
  it('what is public is listed, not judged; no booking check while the calendar is off', async () => {
    expect(await check('public_sites', hosts(host('www.test', { shows: { kind: 'site' } }), host('os.test')))).toMatchObject({ status: 'ok', code: 'listed', items: [{ label: 'www.test' }] })
    expect(await check('public_booking', { bookingPages: async () => [{ id: '1', title: 'Intro', slug: 'intro' }] })).toMatchObject({ status: 'ok', code: 'listed', items: [{ label: 'Intro (/book/intro)' }] })
    expect(await check('public_booking', { bookingPages: async () => null })).toBeUndefined()
  })
})
