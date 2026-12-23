import type { SecurityPerson, SecuritySources } from './checks'
import type { DomainsList, HostView } from '../../../../contracts/sdk/official/published/domains/domains'
import type { BackupStatus } from '$lib/server/ee/client'

export const NOW = new Date('2026-12-07T06:00:00.000Z')
export const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60_000)

export const person = (id: string, role: SecurityPerson['role'], over: Partial<SecurityPerson> = {}): SecurityPerson => ({
  id,
  name: id.toUpperCase(),
  role,
  createdAt: daysAgo(400),
  hasPasskey: true,
  hasBackupEmail: false,
  lastSeenAt: daysAgo(1),
  ...over,
})

export const host = (name: string, over: Partial<HostView> = {}): HostView => ({
  host: name,
  shows: { kind: 'console' },
  email: null,
  records: [],
  claim: null,
  certificate: { host: name, state: 'issued', lastError: null, nextRetryAt: null, notAfter: daysAgo(-60).toISOString() },
  httpsOnly: true,
  ...over,
})

export const record = (purpose: string, status: HostView['records'][number]['status']): HostView['records'][number] => ({
  name: 'x.test',
  type: 'TXT',
  value: 'v',
  purpose,
  status,
  observed: [],
  error: null,
})

export const domains = (hosts: HostView[], over: Partial<DomainsList> = {}): DomainsList => ({
  managed: true,
  reason: null,
  domains: [{ name: 'acme.test', source: 'connected', bought: null, hosts }],
  hosted: null,
  apps: [],
  errors: [],
  ...over,
})

export const backups = (over: Partial<BackupStatus> = {}): BackupStatus => ({
  configured: true,
  target: { endpoint: 'https://s3.example.test', region: 'eu', bucket: 'b', prefix: '', addressing: 'path', accessKeyId: 'AKIDEXAMPLE', hasSecret: true },
  schedule: { hour: 3, minute: 0 },
  retentionDays: 30,
  configuredAt: daysAgo(100).toISOString(),
  keyCreatedAt: daysAgo(100).toISOString(),
  health: { state: 'ok', lastSuccessAt: daysAgo(1).toISOString() },
  runs: [],
  ...over,
})

/** An install where every check is in order. */
export const fineSources = (over: Partial<SecuritySources> = {}): SecuritySources => ({
  now: NOW,
  release: async () => ({
    installed: { release: 'eigenenterprise-0.5.67-0123456789ab', tarball: 't', version: '0.5.67' },
    managed: false,
    latest: { release: 'eigenenterprise-0.5.67-0123456789ab', version: '0.5.67', state: 'installed', notes: null },
    latestError: null,
    job: null,
    plan: null,
    lastOutcome: null,
    rollback: null,
  }),
  backups: async () => backups(),
  backupEndpointOnThisServer: async () => false,
  recoveryCodePending: async () => false,
  people: async () => [person('ana', 'owner'), person('ben', 'admin'), person('cy', 'member')],
  openJoin: async () => false,
  keys: async () => [],
  domains: async () => domains([host('os.acme.test', { records: [record('web', 'ok')] })]),
  consoleHttp: async () => 'redirects',
  bookingPages: async () => [],
  ledgers: async () => [],
  ...over,
})
