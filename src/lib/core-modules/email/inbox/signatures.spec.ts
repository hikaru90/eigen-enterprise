import { describe, expect, it } from 'vitest'
import { composeDraft } from './send'
import { assignPersonalMailbox, createSharedMailbox } from './service'
import { getSignature, setSignature } from './signatures'
import { fixture, message } from './test-fixtures'

/** Saved mail signatures (wish 333c71dd): per person and mailbox, in new mail, replies and forwards. */
async function setup() {
  const f = fixture()
  const ana = await assignPersonalMailbox(f.deps, 'olga', { memberId: 'ana', localPart: 'ana', domainId: 'd-1' })
  const sales = await createSharedMailbox(f.deps, 'olga', { groupId: 'g-sales', localPart: 'sales', domainId: 'd-1' })
  return { ...f, ana, sales }
}

describe('saved signatures', () => {
  it('are each reader’s own, also in a shared mailbox; an empty text removes one', async () => {
    const { deps, sales } = await setup()
    expect(await setSignature(deps, 'ana', { mailboxId: sales.id, text: '-- \nAna\nSales\n' })).toBe('Ana\nSales')
    expect(await getSignature(deps, 'ana', sales.id)).toBe('Ana\nSales')
    expect(await getSignature(deps, 'sam', sales.id)).toBeNull()
    expect(await setSignature(deps, 'ana', { mailboxId: sales.id, text: ' \n' })).toBeNull()
    expect(await getSignature(deps, 'ana', sales.id)).toBeNull()
  })

  it('exist only for a mailbox the person reads, and have a limit', async () => {
    const { deps, ana } = await setup()
    await expect(setSignature(deps, 'olga', { mailboxId: ana.id, text: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(getSignature(deps, 'ben', ana.id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(setSignature(deps, 'ana', { mailboxId: ana.id, text: 'x'.repeat(2001) })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('are in the text of new mail, and above what a reply or forward quotes', async () => {
    const { deps, store, ana, sales } = await setup()
    const mail = message(ana.id)
    await store.insertMessage(mail)
    const compose = (mode: 'new' | 'reply' | 'forward') =>
      composeDraft(deps, 'ana', { mailboxId: ana.id, mode, parentId: mode === 'new' ? null : mail.id })
    expect((await compose('new')).body).toBe('')
    await setSignature(deps, 'ana', { mailboxId: ana.id, text: 'Ana Lind' })
    const fresh = await compose('new')
    expect(fresh.body).toBe('\n\n-- \nAna Lind')
    expect(fresh.fromChoices.map((c) => [c.id, c.signature])).toEqual([[ana.id, 'Ana Lind'], [sales.id, null]])
    for (const mode of ['reply', 'forward'] as const) {
      const d = await compose(mode)
      expect(d.quoted).toContain('Hi Ana, how are you?')
      expect(d.body).toBe(`\n\n-- \nAna Lind${d.quoted}`)
    }
  })
})
