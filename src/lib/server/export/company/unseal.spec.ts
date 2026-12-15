import { describe, expect, it } from 'vitest'
import { unsealRow, type OpenEnvelope } from './unseal'

const open: OpenEnvelope = async ({ ciphertext, userId, table, column }) =>
  ciphertext.startsWith('company:') ? `${ciphertext.slice(8)}|${userId}|${table}|${column}` : null

describe('unsealRow', () => {
  it('writes a shared row’s company-sealed texts as plaintext, drops the ciphertext and keeps what the plain column held', async () => {
    const count = { unsealed: 0, stillSealed: 0 }
    const row = await unsealRow('thought', { id: 't1', user_id: 'u1', raw_text: '[webhook:x]', raw_text_encrypted: 'company:hello' }, open, count)
    expect(row).toEqual({ id: 't1', user_id: 'u1', raw_text: 'hello|u1|thought|raw_text', _unsealed: { raw_text: '[webhook:x]' } })
    expect(count).toEqual({ unsealed: 1, stillSealed: 0 })
  })

  it('parses sealed metadata as JSON', async () => {
    const json: OpenEnvelope = async () => '{"status":"done"}'
    const row = await unsealRow('thought', { id: 't1', user_id: 'u1', metadata: {}, metadata_encrypted: 'company:x' }, json, { unsealed: 0, stillSealed: 0 })
    expect(row.metadata).toEqual({ status: 'done' })
    expect(row._unsealed).toEqual({ metadata: {} })
  })

  it('opens the brain’s content for its owner, or for the company when it has none', async () => {
    const count = { unsealed: 0, stillSealed: 0 }
    const owned = await unsealRow('brain_content', { id: 'b1', owner_user_id: 'u1', sealed_text: 'company:t' }, open, count)
    expect(owned).toEqual({ id: 'b1', owner_user_id: 'u1', text: 't|u1|brain_content|text', _unsealed: { text: null } })
    const company = await unsealRow('brain_content', { id: 'b2', owner_user_id: null, sealed_text: 'company:t' }, open, count)
    expect(company.text).toBe('t|company|brain_content|text')
  })

  it('opens a shared task closure’s title for its principal', async () => {
    const row = await unsealRow('task_closure', { id: 'c1', principal_id: 'p1', title_encrypted: 'company:Ship' }, open, { unsealed: 0, stillSealed: 0 })
    expect(row).toEqual({ id: 'c1', principal_id: 'p1', title: 'Ship|p1|task_closure|title', _unsealed: { title: null } })
  })

  it('keeps a member-sealed envelope sealed and counts it', async () => {
    const count = { unsealed: 0, stillSealed: 0 }
    const row = await unsealRow('text_file', { id: 'n1', user_id: 'u1', body_text_encrypted: 'person:x' }, open, count)
    expect(row.body_text_encrypted).toBe('person:x')
    expect(row._unsealed).toBeUndefined()
    expect(count).toEqual({ unsealed: 0, stillSealed: 1 })
  })

  it('leaves other tables alone', async () => {
    const row = { id: 'x', raw_text_encrypted: 'company:x' }
    expect(await unsealRow('contacts', row, open, { unsealed: 0, stillSealed: 0 })).toBe(row)
  })
})
