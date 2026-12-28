import { describe, expect, it } from 'vitest'
import { bytes, reportRows } from './fields'

const f = { when: (iso: string) => `at ${iso}`, number: (n: number) => String(n) }

const REPORT = {
  protocol: 1,
  eeVersion: '0.6.25',
  features: ['release', 'activity'],
  release: 'eigenenterprise-0.6.25-aaaaaaaaaaaa-linux-x64.tar.gz',
  health: { os: 'healthy', reconcileError: null },
  seats: 4,
  hosts: ['os.acme.example.com'],
  disk: { usedGb: 12.5, totalGb: 80 },
  backup: { lastOkAt: '2026-12-28T03:00:00.000Z', lastError: null },
  mail: { domains: [{ name: 'acme.example.com', receive: true }] },
  aiUsage: [
    { day: '2026-12-28', task: 'assistant.turn', model: 'm', calls: 3, promptTokens: 100, completionTokens: 20, cachedTokens: 0, costUsd: 0.014 },
    { day: '2026-12-28', task: null, model: null, calls: 1, promptTokens: 10, completionTokens: 0, cachedTokens: 0, costUsd: 0.001 },
  ],
  lastUpgrade: { release: 'eigenenterprise-0.6.24-bbbbbbbbbbbb', step: 'done', ok: true, rolledBack: false, at: '2026-12-27T10:00:00.000Z' },
  activity: {
    activePeople1d: 2,
    activePeople7d: 3,
    activePeople30d: 4,
    lastSignInAt: '2026-12-28T08:00:00.000Z',
    signInsByDay: [{ day: '2026-12-28', count: 2 }],
    activeByDay: [],
    errorsByDay: [{ day: '2026-12-26', count: 1 }],
    restartsByDay: [],
    storage: { databaseBytes: 52_400_000, filesBytes: null },
  },
  ignoredFields: [],
  someNewField: { a: 1 },
}

describe('What eigenEnterprise Cloud sees: the rows', () => {
  it('one row per field, in the order sent; every field is there, a new one under its own name with its raw value', () => {
    const rows = reportRows(REPORT, f)
    expect(rows.map((r) => r.key)).toEqual(Object.keys(REPORT))
    expect(rows.at(-1)).toEqual({ key: 'someNewField', label: 'someNewField', lines: ['{"a":1}'] })
    for (const r of rows) expect(r.lines.length).toBeGreaterThan(0)
  })

  it('shows the actual values in plain words', () => {
    const by = Object.fromEntries(reportRows(REPORT, f).map((r) => [r.key, r.lines]))
    expect(by.seats).toEqual(['4'])
    expect(by.hosts).toEqual(['os.acme.example.com'])
    expect(by.disk).toEqual(['12.5 GB of 80 GB used'])
    expect(by.backup).toEqual(['Last good backup: at 2026-12-28T03:00:00.000Z'])
    expect(by.mail).toEqual(['acme.example.com (receives mail)'])
    expect(by.aiUsage).toEqual(['2 rows by day, task and model: 4 calls, 130 tokens, 0.02 US dollars'])
    expect(by.lastUpgrade).toEqual(['eigenenterprise-0.6.24-bbbbbbbbbbbb: installed at 2026-12-27T10:00:00.000Z'])
    expect(by.activity).toEqual([
      'People active: 2 in the last day, 3 in the last 7 days, 4 in the last 30 days',
      'Last sign-in: at 2026-12-28T08:00:00.000Z',
      'Sign-ins per day: 2026-12-28: 2',
      'People active per day: None',
      'Server errors per day: 2026-12-26: 1',
      'Restarts per day: None',
      'Database: 52.4 MB · Files: This server could not say this time.',
    ])
  })

  it('null values say what they mean', () => {
    const by = Object.fromEntries(reportRows({ ...REPORT, seats: null, backup: null, activity: null, aiUsage: null, release: null }, f).map((r) => [r.key, r.lines]))
    expect(by.seats).toEqual(['This server could not say this time.'])
    expect(by.backup).toEqual(['Not set up'])
    expect(by.activity).toEqual(['This server could not say this time.'])
    expect(by.aiUsage).toEqual(['This server could not say this time.'])
    expect(by.release).toEqual(['None'])
  })

  it('bytes in decimal units', () => {
    expect(bytes(999)).toBe('999 bytes')
    expect(bytes(1_500)).toBe('1.5 kB')
    expect(bytes(2_000_000_000)).toBe('2 GB')
  })
})
