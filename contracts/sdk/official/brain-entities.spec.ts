import { describe, expect, it } from 'vitest'
import type { OfficialModuleContext } from './module'
import { brainEntitiesOf, BrainEntityConflictError, isBrainEntityConflict, type WithBrainEntities } from './brain-intake'
import { normalizeDomain } from './hostname'
import { memoryBrainEntities } from './test-kernel'

/**
 * brainEntitiesOf(ctx) as a module sees it, over the test kernel's in-memory brain (the semantics of
 * $lib/server/brain/graph/ensure.ts, which ensure.spec.ts pins on the core's side).
 */
const ctxWith = (host: WithBrainEntities['brainEntities']) => ({ moduleId: 'crm', brainEntities: host }) as unknown as OfficialModuleContext

describe('brainEntitiesOf(ctx).ensure over memoryBrainEntities', () => {
  it('creates a person keyed by its addresses as the module, finds it again (idempotent), and entityByIdentifier sees it', async () => {
    const host = memoryBrainEntities({ normalizeDomain })
    const brain = brainEntitiesOf(ctxWith(host))
    const input = { kind: 'person' as const, identifiers: [{ kind: 'email' as const, value: 'Bob@Acme.test' }, { kind: 'email' as const, value: 'bob.stone@acme.test' }], label: 'Bob Stone' }
    const bob = await brain.ensure(input, { by: 'ana' })
    expect(bob).toMatchObject({ kind: 'person', label: 'Bob Stone', memberUserId: null })
    expect(bob.identifiers.map((i) => [i.value, i.source, i.addedBy])).toEqual([
      ['bob.stone@acme.test', 'module:crm', 'ana'],
      ['bob@acme.test', 'module:crm', 'ana'],
    ])
    expect(await brain.ensure({ ...input, label: 'Robert' }, { by: null })).toEqual(bob)
    expect(host.entities.size).toBe(1)
    expect(await brain.entityByIdentifier('ana', 'email', 'BOB@acme.test')).toMatchObject({ id: bob.id, label: 'Bob Stone' })
  })

  it('an organisation by its registrable domain; free mail refused; one held identifier wins and the rest attach', async () => {
    const host = memoryBrainEntities({ normalizeDomain })
    const acme = host.add({ kind: 'organisation', label: 'ACME GmbH', identifiers: [{ kind: 'domain', value: 'acme.de' }] })
    const brain = brainEntitiesOf(ctxWith(host))
    const out = await brain.ensure({ kind: 'organisation', identifiers: [{ kind: 'domain', value: 'https://www.acme.com/' }, { kind: 'domain', value: 'acme.de' }], label: 'Acme' }, { by: null })
    expect(out).toMatchObject({ id: acme.id, label: 'ACME GmbH' })
    expect(out.identifiers.map((i) => i.value)).toEqual(['acme.com', 'acme.de'])
    await expect(brain.ensure({ kind: 'organisation', identifiers: [{ kind: 'domain', value: 'gmail.com' }], label: 'Gmail' }, { by: null })).rejects.toThrow(/free-mail/)
  })

  it('identifiers on two entities: BrainEntityConflictError (recognised by name), nothing attached', async () => {
    const host = memoryBrainEntities({ normalizeDomain })
    const a = host.add({ kind: 'person', label: 'Bob', identifiers: [{ kind: 'email', value: 'bob@acme.test' }] })
    const b = host.add({ kind: 'person', label: 'Robert', identifiers: [{ kind: 'email', value: 'robert@acme.test' }] })
    const err = await brainEntitiesOf(ctxWith(host))
      .ensure({ kind: 'person', identifiers: [{ kind: 'email', value: 'bob@acme.test' }, { kind: 'email', value: 'robert@acme.test' }, { kind: 'email', value: 'new@acme.test' }], label: 'Bob' }, { by: null })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BrainEntityConflictError)
    expect(isBrainEntityConflict(err)).toBe(true)
    expect((err as BrainEntityConflictError).holders.map((h) => h.entityId)).toEqual([a.id, b.id])
    expect(host.identifiers.has('email:new@acme.test')).toBe(false)
  })

  it('a member’s address is the member; a deal is keyed by the module’s ref', async () => {
    const host = memoryBrainEntities({ normalizeDomain, members: [{ userId: 'u1', name: 'Ana Ruiz', email: 'ana@kindred.test' }] })
    const brain = brainEntitiesOf(ctxWith(host))
    expect(await brain.ensure({ kind: 'person', identifiers: [{ kind: 'email', value: 'ana@kindred.test' }], label: 'Ana' }, { by: null })).toMatchObject({ label: 'Ana Ruiz', memberUserId: 'u1' })
    const deal = await brain.ensure({ kind: 'deal', identifiers: [], label: 'Acme renewal', ref: 'rec-1' }, { by: null })
    expect(await brain.ensure({ kind: 'deal', identifiers: [], label: 'Other', ref: 'rec-1' }, { by: null })).toEqual(deal)
    await expect(brain.ensure({ kind: 'deal', identifiers: [], label: 'No ref' }, { by: null })).rejects.toThrow(/needs its `ref`/)
  })

  it('attachIdentifier keeps the core’s refusals: taken by another entity, the wrong entity kind', async () => {
    const host = memoryBrainEntities({ normalizeDomain })
    const acme = host.add({ kind: 'organisation', label: 'Acme', identifiers: [{ kind: 'domain', value: 'acme.de' }] })
    const other = host.add({ kind: 'organisation', label: 'Other' })
    const brain = brainEntitiesOf(ctxWith(host))
    expect(await brain.attachIdentifier(acme.id, 'domain', 'www.acme.de', { by: null })).toMatchObject({ value: 'acme.de', source: 'intake' })
    await expect(brain.attachIdentifier(other.id, 'domain', 'acme.de', { by: null })).rejects.toThrow(/already belongs/)
    await expect(brain.attachIdentifier(acme.id, 'email', 'x@acme.de', { by: null })).rejects.toThrow(/keys a person/)
  })
})
