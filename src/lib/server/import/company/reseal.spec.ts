import { describe, expect, it } from 'vitest'
import { unsealRow, type OpenEnvelope } from '$lib/server/export/company/unseal'
import { resealRow, type Seal } from './reseal'

const seal: Seal = async ({ userId, table, column, plaintext }) => `sealed(${userId}|${table}|${column}|${plaintext})`
const open: OpenEnvelope = async ({ ciphertext }) => (ciphertext.startsWith('company:') ? ciphertext.slice(8) : null)

describe('resealRow', () => {
  it('seals an opened thought again with this install’s key and puts the placeholder back', async () => {
    const r = await resealRow('thought', { id: 't1', user_id: 'm1', raw_text: 'the task', _unsealed: { raw_text: '[task]' } }, seal)
    expect(r).toEqual({ row: { id: 't1', user_id: 'm1', raw_text: '[task]', raw_text_encrypted: 'sealed(m1|thought|raw_text|the task)' } })
  })

  it('seals JSON as JSON text', async () => {
    const r = await resealRow('thought', { id: 't1', user_id: 'm1', metadata: { a: 1 }, _unsealed: { metadata: {} } }, seal)
    expect(r).toEqual({ row: { id: 't1', user_id: 'm1', metadata: {}, metadata_encrypted: 'sealed(m1|thought|metadata|{"a":1})' } })
  })

  it('seals the brain’s content into sealed_text for its owner or the company, with no plain column left', async () => {
    const r = await resealRow('brain_content', { id: 'b1', owner_user_id: null, text: 'hello', _unsealed: { text: null } }, seal)
    expect(r).toEqual({ row: { id: 'b1', owner_user_id: null, sealed_text: 'sealed(company|brain_content|text|hello)' } })
  })

  it('round-trips what the export opened', async () => {
    const exported = await unsealRow('task_closure', { id: 'c1', principal_id: 'p1', title_encrypted: 'company:Ship it' }, open, { unsealed: 0, stillSealed: 0 })
    expect(await resealRow('task_closure', exported, seal)).toEqual({ row: { id: 'c1', principal_id: 'p1', title_encrypted: 'sealed(p1|task_closure|title|Ship it)' } })
  })

  it('skips a row whose envelope only the old install could open', async () => {
    const r = await resealRow('text_file', { id: 'n1', user_id: 'm1', body_text: '', body_text_encrypted: 'person:x' }, seal)
    expect(r).toMatchObject({ skip: expect.stringContaining('member’s own key') })
  })

  it('leaves a never-sealed row as it is', async () => {
    const row = { id: 't1', user_id: 'm1', raw_text: 'plain', raw_text_encrypted: null }
    expect(await resealRow('thought', row, seal)).toEqual({ row })
  })
})
