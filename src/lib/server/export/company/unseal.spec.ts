import { describe, expect, it } from 'vitest'
import { unsealRow, type OpenEnvelope } from './unseal'

const open: OpenEnvelope = async ({ ciphertext, userId, table, column }) =>
  ciphertext.startsWith('company:') ? `${ciphertext.slice(8)}|${userId}|${table}|${column}` : null

describe('unsealRow', () => {
  it('writes a shared row’s company-sealed texts as plaintext and drops the ciphertext', async () => {
    const count = { unsealed: 0, stillSealed: 0 }
    const row = await unsealRow('thought', { id: 't1', user_id: 'u1', raw_text: '', raw_text_encrypted: 'company:hello' }, open, count)
    expect(row).toEqual({ id: 't1', user_id: 'u1', raw_text: 'hello|u1|thought|raw_text' })
    expect(count).toEqual({ unsealed: 1, stillSealed: 0 })
  })

  it('parses sealed metadata as JSON', async () => {
    const json: OpenEnvelope = async () => '{"status":"done"}'
    const row = await unsealRow('thought', { id: 't1', user_id: 'u1', metadata_encrypted: 'company:x' }, json, { unsealed: 0, stillSealed: 0 })
    expect(row.metadata).toEqual({ status: 'done' })
  })

  it('never opens a private row (it is metadata only already)', async () => {
    let opened = false
    const spy: OpenEnvelope = async () => {
      opened = true
      return 'x'
    }
    const row = { id: 't1', user_id: 'u1', _private: true }
    expect(await unsealRow('thought', row, spy, { unsealed: 0, stillSealed: 0 })).toBe(row)
    expect(opened).toBe(false)
  })

  it('keeps a member-sealed envelope sealed and counts it', async () => {
    const count = { unsealed: 0, stillSealed: 0 }
    const row = await unsealRow('text_file', { id: 'n1', user_id: 'u1', body_text_encrypted: 'person:x' }, open, count)
    expect(row.body_text_encrypted).toBe('person:x')
    expect(count).toEqual({ unsealed: 0, stillSealed: 1 })
  })

  it('leaves other tables alone', async () => {
    const row = { id: 'x', raw_text_encrypted: 'company:x' }
    expect(await unsealRow('contacts', row, open, { unsealed: 0, stillSealed: 0 })).toBe(row)
  })
})
