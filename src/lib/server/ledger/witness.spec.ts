import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { canonicalJson, requestWitness, verifyWitnessReceipt, type WitnessReceipt } from './witness'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const spki = publicKey.export({ format: 'der', type: 'spki' })
const rawPublic = spki.subarray(12).toString('base64')

const statement = { v: 1 as const, box: 'box_1', ledger: 'invoices', seq: 42, hash: 'a'.repeat(64), witnessedAt: '2026-12-21T02:00:00.000Z' }
const receipt: WitnessReceipt = {
  statement,
  signature: sign(null, Buffer.from(canonicalJson(statement), 'utf8'), privateKey).toString('base64'),
  keyId: 'k1',
}
const head = { ledger: 'invoices', seq: 42, hash: 'a'.repeat(64) }
const config = { apiBase: 'https://cloud.test', token: 't' } as never

describe('canonicalJson', () => {
  it('sorts keys and drops whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: 'x', c: [2, 1] } })).toBe('{"a":{"c":[2,1],"d":"x"},"b":1}')
  })
})

describe('verifyWitnessReceipt', () => {
  it('accepts a receipt Cloud signed (raw and SPKI key forms)', () => {
    expect(verifyWitnessReceipt(receipt, rawPublic)).toBe(true)
    expect(verifyWitnessReceipt(receipt, spki.toString('base64'))).toBe(true)
  })

  it('rejects a tampered statement', () => {
    expect(verifyWitnessReceipt({ ...receipt, statement: { ...statement, hash: 'b'.repeat(64) } }, rawPublic)).toBe(false)
    expect(verifyWitnessReceipt({ ...receipt, statement: { ...statement, seq: 41 } }, rawPublic)).toBe(false)
  })
})

describe('requestWitness', () => {
  it('throws ledger_witness_conflict on 409', async () => {
    const fetch = (async () => new Response(JSON.stringify({ error: 'conflict' }), { status: 409 })) as unknown as typeof globalThis.fetch
    await expect(requestWitness({ config, fetch }, head)).rejects.toMatchObject({ code: 'ledger_witness_conflict' })
  })

  it('fails loud without a Cloud connection', async () => {
    await expect(requestWitness({ config: null, fetch: globalThis.fetch }, head)).rejects.toMatchObject({ code: 'not_configured' })
  })

  it('posts the head with the box token and returns the receipt', async () => {
    let seen: Request | undefined
    const fetch = (async (url: string, init: RequestInit) => {
      seen = new Request(url, init)
      return new Response(JSON.stringify(receipt), { status: 200 })
    }) as unknown as typeof globalThis.fetch
    expect(await requestWitness({ config, fetch }, head)).toEqual(receipt)
    expect(seen?.url).toBe('https://cloud.test/api/ledger/v1/witness')
    expect(seen?.headers.get('authorization')).toBe('Bearer t')
  })
})
