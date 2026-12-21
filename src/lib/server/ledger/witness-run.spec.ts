import { generateKeyPairSync, sign } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppendInput } from './append'
import type { LedgerName } from './types'
import type { VerifyResult } from './verify'
import { canonicalJson } from './witness'
import {
  clearWitnessKeyCache,
  verifyAllLedgers,
  verifyDue,
  witnessDue,
  witnessLedgers,
  type LedgerAlarm,
  type StoredEvent,
  type WitnessRunDeps,
} from './witness-run'

const config = { apiBase: 'https://cloud.test', token: 'box-token' }
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const rawPublic = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64')
const other = generateKeyPairSync('ed25519')

function receiptFor(head: { ledger: string; seq: number; hash: string }, key = privateKey) {
  const statement = { v: 1, box: 'box_1', ledger: head.ledger, seq: head.seq, hash: head.hash, witnessedAt: '2026-12-21T02:31:00.000Z' }
  return { statement, signature: sign(null, Buffer.from(canonicalJson(statement)), key).toString('base64'), keyId: 'k1' }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** One in-memory ledger: events appended by the run move its head. */
function fakeDeps(opts: { witness?: (head: { ledger: string; seq: number; hash: string }) => Response; verify?: VerifyResult; config?: typeof config | null } = {}) {
  const events: Array<{ ledger: LedgerName; seq: number; kind: string; payload: unknown }> = [
    { ledger: 'journal', seq: 1, kind: 'invoice.issued', payload: {} },
    { ledger: 'journal', seq: 2, kind: 'invoice.issued', payload: {} },
  ]
  const hashOf = (seq: number) => seq.toString(16).padStart(64, '0')
  const appended: AppendInput[] = []
  const alarms: LedgerAlarm[] = []
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith('/api/ledger/v1/witness/public-key')) return json(200, { keyId: 'k1', publicKey: rawPublic })
    if (u.endsWith('/api/ledger/v1/witness') && init?.method === 'POST') {
      const head = JSON.parse(String(init.body)) as { ledger: string; seq: number; hash: string }
      return (opts.witness ?? ((h) => json(200, receiptFor(h))))(head)
    }
    return json(404, {})
  })
  const deps: WitnessRunDeps = {
    config: opts.config === undefined ? config : opts.config,
    fetch: fetch as unknown as typeof globalThis.fetch,
    heads: async () => {
      const last = events.at(-1)!
      return [{ ledger: 'journal', seq: last.seq, hash: hashOf(last.seq) }]
    },
    lastOf: async (ledger, kinds, not = false): Promise<StoredEvent | null> => {
      const e = [...events].reverse().find((x) => x.ledger === ledger && kinds.includes(x.kind) !== not)
      return e ? { seq: e.seq, at: '2026-12-21T02:31:00.000Z', payload: e.payload } : null
    },
    append: async (input) => {
      appended.push(input)
      events.push({ ledger: input.ledger, seq: events.length + 1, kind: input.kind, payload: input.payload })
    },
    verify: async () => opts.verify ?? { ok: true, count: events.length, headSeq: events.length, headHash: hashOf(events.length) },
    alarm: async (a) => {
      alarms.push(a)
    },
  }
  return { deps, appended, alarms, fetch, events }
}

beforeEach(() => clearWitnessKeyCache())

describe('witnessLedgers', () => {
  it('appends one `witnessed` event with Cloud’s checked receipt for the head', async () => {
    const f = fakeDeps()
    const r = await witnessLedgers(f.deps)
    expect(r).toEqual({ status: 'done', witnessed: [{ ledger: 'journal', seq: 2, keyId: 'k1' }], current: [] })
    expect(f.appended).toHaveLength(1)
    expect(f.appended[0]).toMatchObject({
      ledger: 'journal',
      kind: 'witnessed',
      actor: { id: 'system', kind: 'system', name: 'eigenEnterprise' },
      subjectId: null,
      payload: { statement: { ledger: 'journal', seq: 2 }, keyId: 'k1' },
    })
    expect(f.alarms).toEqual([])
  })

  it('a second run with an unchanged head asks Cloud nothing and appends nothing', async () => {
    const f = fakeDeps()
    await witnessLedgers(f.deps)
    f.fetch.mockClear()
    const r = await witnessLedgers(f.deps)
    expect(r).toEqual({ status: 'done', witnessed: [], current: ['journal'] })
    expect(f.appended).toHaveLength(1)
    expect(f.fetch).not.toHaveBeenCalled()
  })

  it('fetches Cloud’s public key once per keyId', async () => {
    const f = fakeDeps()
    await witnessLedgers(f.deps)
    f.events.push({ ledger: 'journal', seq: f.events.length + 1, kind: 'invoice.issued', payload: {} })
    await witnessLedgers(f.deps)
    const keyCalls = f.fetch.mock.calls.filter(([u]) => String(u).endsWith('/public-key'))
    expect(keyCalls).toHaveLength(1)
    expect(f.appended).toHaveLength(2)
  })

  it('on a conflict (Cloud witnessed another history) appends nothing, raises the alarm and rethrows', async () => {
    const f = fakeDeps({ witness: () => json(409, { error: 'conflict' }) })
    await expect(witnessLedgers(f.deps)).rejects.toMatchObject({ code: 'ledger_witness_conflict' })
    expect(f.appended).toEqual([])
    expect(f.alarms).toEqual([expect.objectContaining({ ledger: 'journal', seq: 2, reason: 'witness' })])
  })

  it('throws on a receipt with a bad signature and appends nothing', async () => {
    const f = fakeDeps({ witness: (h) => json(200, receiptFor(h, other.privateKey)) })
    await expect(witnessLedgers(f.deps)).rejects.toThrow(/valid signature/)
    expect(f.appended).toEqual([])
  })

  it('without Cloud config does nothing and answers unwitnessed', async () => {
    const f = fakeDeps({ config: null })
    expect(await witnessLedgers(f.deps)).toEqual({ status: 'unwitnessed' })
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.appended).toEqual([])
  })
})

describe('verifyAllLedgers', () => {
  it('an intact chain gets a `verified` event', async () => {
    const f = fakeDeps()
    const r = await verifyAllLedgers(f.deps)
    expect(r).toEqual([expect.objectContaining({ ledger: 'journal', ok: true })])
    expect(f.appended).toEqual([
      expect.objectContaining({ ledger: 'journal', kind: 'verified', actor: { id: 'system', kind: 'system', name: 'eigenEnterprise' }, payload: { ok: true, count: 2, headSeq: 2 } }),
    ])
    expect(f.alarms).toEqual([])
  })

  it('a broken chain raises the alarm and gets nothing appended on top', async () => {
    const f = fakeDeps({ verify: { ok: false, count: 1, firstBadSeq: 2, reason: 'hash does not match the event’s content' } })
    const r = await verifyAllLedgers(f.deps)
    expect(r).toEqual([expect.objectContaining({ ledger: 'journal', ok: false, firstBadSeq: 2 })])
    expect(f.appended).toEqual([])
    expect(f.alarms).toEqual([{ ledger: 'journal', seq: 2, reason: 'chain', detail: 'hash does not match the event’s content' }])
  })
})

describe('the night’s slots', () => {
  it('witnesses once a day, at its slot between 02:00 and 04:00', () => {
    expect(witnessDue(new Date(2026, 11, 21, 2, 29), 30, null)).toBe(false)
    expect(witnessDue(new Date(2026, 11, 21, 2, 30), 30, null)).toBe(true)
    expect(witnessDue(new Date(2026, 11, 21, 2, 40), 30, new Date(2026, 11, 21).toDateString())).toBe(false)
    expect(witnessDue(new Date(2026, 11, 21, 4, 0), 30, null)).toBe(false)
  })

  it('verifies Sunday night from 03:00, once a week', () => {
    const sunday = new Date(2026, 11, 20, 3, 10)
    expect(verifyDue(sunday, null)).toBe(true)
    expect(verifyDue(new Date(2026, 11, 20, 2, 50), null)).toBe(false)
    expect(verifyDue(new Date(2026, 11, 21, 3, 10), null)).toBe(false)
    expect(verifyDue(sunday, new Date(2026, 11, 20, 3, 0).toISOString())).toBe(false)
    expect(verifyDue(sunday, new Date(2026, 11, 13, 3, 0).toISOString())).toBe(true)
  })
})
