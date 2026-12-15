import type { GraphExtraction } from './extract'
import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reportToBrain, nextItemsFor, markProcessed } from '$lib/server/brain/intake/port'
import type { BrainItem, BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { appDbRole } from '$lib/server/db/tenant-session'
import { ageProjection, dbCypherRunner, runCompanyBrainRead, type GraphProjection } from './age'
import { runGraphCompilerPass, type CompilerDeps } from './compiler'
import { ensureEntity, type EnsureDeps, type EnsureStore } from './ensure'
import { attachIdentifier, claimIdentifier, detachIdentifier, IdentifierTakenError, identifiersOf, resolveByIdentifier } from './identifiers'
import { entityByIdentifier, entityGet, entityList } from './read'
import { companyBrainSearch, type SearchDeps } from './search'
import { mergeEntities, pgResolverStore, removeEntityAlias } from './store'
import { BrainEntityConflictError } from '../../../../../contracts/sdk/official/brain-intake'
import { bagOfWordsVector } from './testing'

/**
 * The company graph on the test database (plan/phase-brain-wiki.md W2): the compiler drains the
 * intake's graph queue, members resolve by structure, deletions remove content, search filters by
 * access before ranking (also without RLS: the admin handle), RLS holds underneath, merge moves
 * edges. Every case runs in a rolled-back transaction. Model calls are deterministic doubles.
 */

const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

describe.skipIf(!url)('company graph (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const anna = `cg_anna_${tag}`
  const ben = `cg_ben_${tag}`
  const cara = `cg_cara_${tag}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
  })
  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: AppDatabase) => Promise<void>): Promise<void> {
    await expect(
      db.transaction(async (tx) => {
        const t = tx as unknown as AppDatabase
        for (const [id, name] of [
          [anna, 'Anna Berg'],
          [ben, 'Ben Okafor'],
          [cara, 'Cara Lind'],
        ]) {
          await t.execute(dsql`INSERT INTO "user" (id, name, email, email_verified) VALUES (${id}, ${name}, ${`${id}@test.invalid`}, true)`)
        }
        await fn(t)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  const item = (id: string, over: Partial<BrainItem> = {}): BrainItem => ({
    sourceModule: 'memory',
    sourceKind: 'document',
    sourceId: `${id}_${tag}`,
    version: 1,
    ownerUserId: anna,
    audience: { kind: 'company' },
    title: id,
    text: '',
    occurredAt: new Date('2026-12-01T10:00:00Z'),
    ref: `/m/memory/notes/${id}`,
    ...over,
  })

  // Extraction double: names written as [[kind:Name]] in the text; relations as {{A|verb|B}}.
  const extract = async (_payer: string, i: { text: string }): Promise<GraphExtraction> => ({
    entities: [...i.text.matchAll(/\[\[(\w+):([^\]|]+)(?:\|([^\]]+))?\]\]/g)].map((m) => ({ kind: m[1] as never, name: m[2]!, ...(m[3] ? { email: m[3] } : {}) })),
    relations: [...i.text.matchAll(/\{\{([^|]+)\|(\w+)\|([^}]+)\}\}/g)].map((m) => ({ subject: m[1]!, verb: m[2] as never, object: m[3]! })),
  })

  function compilerDeps(tx: AppDatabase, projected: string[] = []): CompilerDeps {
    const projection: GraphProjection = {
      upsertContent: async (p) => void projected.push(`up:${p.contentId}`),
      removeContent: async (id) => void projected.push(`rm:${id}`),
      mergeEntity: async () => {},
    }
    const store = pgResolverStore(tx)
    return {
      db: tx,
      // The shared test DB holds thousands of other runs' users: only this run's members are candidates.
      store: { ...store, membersWithoutEntity: async () => (await store.membersWithoutEntity()).filter((m) => [anna, ben, cara].includes(m.userId)) },
      payerOf: async (i) => i.ownerUserId ?? anna,
      embedContent: async (_p, text) => bagOfWordsVector(text),
      embedLabel: async (_p, label) => bagOfWordsVector(label),
      extract,
      same: () => async () => ({ choice: 'different', confidence: 0.97, decisionId: 'd' }),
      seal: async (_i, plain) => `sealed:${plain}`,
      projection,
      // The shared test DB may hold other branches' queued items: only this run's.
      next: async (limit) => (await nextItemsFor('graph', 500, tx)).filter((i) => i.sourceId.endsWith(`_${tag}`)).slice(0, limit),
      mark: (i: BrainQueueItem, r) => markProcessed('graph', i.id, i.version, r, tx),
      release: async () => {},
      record: async () => {},
    }
  }

  const searchDeps = (tx: AppDatabase): SearchDeps => ({
    db: tx,
    embed: async (_r, q) => bagOfWordsVector(q),
    unseal: async (row) => row.sealedText.replace(/^sealed:/, ''),
    rerank: async (_r, _q, c) => c,
  })

  it('compiles items once per version, resolves members by structure, removes deleted items', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item('orion', { text: `[[person:Anna|${anna}@test.invalid]] leads [[project:Project Orion]]. {{Anna|leads|Project Orion}}` }) },
          { op: 'upsert', item: item('dm', { audience: { kind: 'members', userIds: [ben] }, text: 'Salary talk about [[project:Project Orion]] budget', entityHints: { userIds: [ben] } }) },
        ],
        tx,
      )
      const projected: string[] = []
      const first = await runGraphCompilerPass(compilerDeps(tx, projected), { limit: 50 })
      expect(first).toMatchObject({ compiled: 2, failed: 0 })
      expect(projected.filter((p) => p.startsWith('up:'))).toHaveLength(2)

      const people = await entityList(tx, { userId: cara }, { kind: 'person', limit: 50 })
      const annaEntity = people.find((p) => p.memberUserId === anna)
      expect(annaEntity?.label).toBe('Anna Berg')
      expect(people.find((p) => p.memberUserId === ben)).toBeTruthy()
      const orion = (await entityList(tx, { userId: cara }, { kind: 'project', labelContains: 'Orion', limit: 5 }))[0]!
      // Cara sees the company mention only; Ben sees both.
      expect(orion.mentions).toBe(1)
      expect((await entityList(tx, { userId: ben }, { kind: 'project', labelContains: 'Orion', limit: 5 }))[0]!.mentions).toBe(2)
      const detail = await entityGet(tx, { userId: cara }, annaEntity!.id)
      expect(detail!.activity).toEqual([expect.objectContaining({ actor: 'Anna Berg', verb: 'leads', object: 'Project Orion' })])

      // Same version again: nothing to do.
      expect(await runGraphCompilerPass(compilerDeps(tx), { limit: 50 })).toMatchObject({ compiled: 0, failed: 0 })

      await reportToBrain({ op: 'delete', key: { sourceModule: 'memory', sourceKind: 'document', sourceId: `orion_${tag}` }, version: 2 }, tx)
      const removed = await runGraphCompilerPass(compilerDeps(tx, projected), { limit: 50 })
      expect(removed).toMatchObject({ removed: 1 })
      expect(projected.at(-1)).toMatch(/^rm:/)
      expect((await entityGet(tx, { userId: cara }, annaEntity!.id))!.activity).toEqual([])
    })
  })

  it('search filters by access before ranking — on the admin handle too — and RLS holds underneath', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item('pub', { text: 'Pricing for [[product:Atlas]] is per seat' }) },
          { op: 'upsert', item: item('priv', { ownerUserId: ben, audience: { kind: 'owner' }, text: 'Pricing secret for [[product:Atlas]] discount' }) },
        ],
        tx,
      )
      await runGraphCompilerPass(compilerDeps(tx), { limit: 50 })
      const asCara = await companyBrainSearch({ userId: cara }, 'Atlas pricing', 10, searchDeps(tx))
      expect(asCara.map((e) => e.sourceId)).toEqual([`pub_${tag}`])
      expect(asCara[0]).toMatchObject({ sourceModule: 'memory', sourceKind: 'document', ref: '/m/memory/notes/pub' })
      const asBen = await companyBrainSearch({ userId: ben }, 'Atlas pricing secret', 10, searchDeps(tx))
      expect(asBen.map((e) => e.sourceId).sort()).toEqual([`priv_${tag}`, `pub_${tag}`].sort())
      expect(asBen[0]!.sourceId).toBe(`priv_${tag}`)

      // RLS as the app role: Cara's session reads no row of Ben's private content, entities yes.
      await tx.execute(dsql.raw(`set local role ${appDbRole()}`))
      await tx.execute(dsql`select set_config('app.current_user_id', ${cara}, true)`)
      const visible = await tx.execute<{ source_id: string }>(dsql`SELECT source_id FROM brain_content WHERE source_id LIKE ${`%_${tag}`}`)
      expect((visible as unknown as Array<{ source_id: string }>).map((r) => r.source_id)).toEqual([`pub_${tag}`])
      const ents = await tx.execute<{ n: number }>(dsql`SELECT count(*)::int AS n FROM brain_entity WHERE label = 'Atlas'`)
      expect((ents as unknown as Array<{ n: number }>)[0]!.n).toBe(1)
      const mentions = await tx.execute<{ n: number }>(dsql`SELECT count(*)::int AS n FROM brain_content_entity ce JOIN brain_entity e ON e.id = ce.entity_id WHERE e.label = 'Atlas'`)
      expect((mentions as unknown as Array<{ n: number }>)[0]!.n).toBe(1)
    })
  })

  it('merge moves aliases, mentions and activity; the merged key still resolves', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item('a', { text: '[[organisation:Acme GmbH]] signed. {{Anna Berg|contacted|Acme GmbH}} [[person:Anna Berg]]' }) },
          { op: 'upsert', item: item('b', { text: '[[organisation:ACME]] called back' }) },
        ],
        tx,
      )
      await runGraphCompilerPass(compilerDeps(tx), { limit: 50 })
      const orgs = await entityList(tx, { userId: cara }, { kind: 'organisation', limit: 10 })
      const acmeGmbh = orgs.find((o) => o.label === 'Acme GmbH')!
      const acme = orgs.find((o) => o.label === 'ACME')!
      const r = await mergeEntities(tx, acme.id, acmeGmbh.id)
      expect(r.movedMentions).toBe(1)
      const after = await entityList(tx, { userId: cara }, { kind: 'organisation', limit: 10 })
      expect(after.map((o) => o.label)).toEqual(['Acme GmbH'])
      expect(after[0]!.mentions).toBe(2)
      expect((await pgResolverStore(tx).entityByKey('organisation', 'acme'))!.id).toBe(acmeGmbh.id)
      const viaOld = await entityGet(tx, { userId: cara }, acme.id)
      expect(viaOld).toMatchObject({ id: acmeGmbh.id, mergedFrom: acme.id })
      expect(viaOld!.aliases).toContain('ACME')
      await expect(mergeEntities(tx, acme.id, acmeGmbh.id)).rejects.toThrow(/already merged/)
    })
  })

  // Prod 2026-12-04: "Bengt", "Marion", "Martin Mai" … sat on the owner's member entity as aliases.
  it('removing a wrong alias splits the name off: its items compile again and the name gets its own entity', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        { op: 'upsert', item: item('bengt', { text: '[[person:Bengt]] called [[organisation:Acme GmbH]]. {{Bengt|contacted|Acme GmbH}}' }) },
        tx,
      )
      const glue = compilerDeps(tx)
      // A (sure) `same` against the first candidate — the member — glues "Bengt" onto Anna.
      glue.same = () => async (_m, c) => ({ choice: c.memberUserId === anna ? 'same' : 'different', confidence: c.memberUserId === anna ? 0.95 : 0.97, decisionId: 'd' })
      glue.store = { ...glue.store, nearestMemberEntities: async (emb, limit) => (await pgResolverStore(tx).nearestMemberEntities(emb, 500)).filter((e) => e.memberUserId === anna).slice(0, limit) }
      expect(await runGraphCompilerPass(glue, { limit: 50 })).toMatchObject({ compiled: 1, failed: 0 })
      const annaId = (await pgResolverStore(tx).entityOfMember(anna))!.id
      expect((await entityGet(tx, { userId: cara }, annaId))!.aliases).toContain('Bengt')
      expect((await entityGet(tx, { userId: cara }, annaId))!.activity).toEqual([expect.objectContaining({ actor: 'Anna Berg', verb: 'contacted' })])

      await expect(removeEntityAlias(tx, annaId, 'Anna Berg')).rejects.toThrow(/own name/)
      await expect(removeEntityAlias(tx, annaId, 'Nobody')).rejects.toThrow(/no alias/i)
      const r = await removeEntityAlias(tx, annaId, 'Bengt')
      expect(r.requeuedItems).toBe(1)
      expect(r.removedContentIds).toHaveLength(1)
      expect((await entityGet(tx, { userId: cara }, annaId))!.aliases).not.toContain('Bengt')
      expect((await entityGet(tx, { userId: cara }, annaId))!.activity).toEqual([])

      // Recompiled behind the gate (nothing is sure now): "Bengt" is a person of its own.
      expect(await runGraphCompilerPass(compilerDeps(tx), { limit: 50 })).toMatchObject({ compiled: 1, failed: 0 })
      const bengt = (await entityList(tx, { userId: cara }, { kind: 'person', labelContains: 'Bengt', limit: 5 }))[0]!
      expect(bengt.memberUserId).toBeNull()
      expect((await entityGet(tx, { userId: cara }, bengt.id))!.activity).toEqual([expect.objectContaining({ actor: 'Bengt', verb: 'contacted', object: 'Acme GmbH' })])
      expect((await entityGet(tx, { userId: cara }, annaId))!.activity).toEqual([])
    })
  })

  // CRM groundwork (plan/phase-crm.md C0): organisations keyed by domain, people by address.
  it('keys entities by domain and address: structured hints, attach and its refusals, merge carries them, detach', async () => {
    await inRolledBackTx(async (tx) => {
      const domain = `acme-${tag}.co.uk`
      await reportToBrain(
        [
          {
            op: 'upsert',
            item: item('mail1', {
              text: '[[organisation:Acme GmbH]] sent the offer',
              entityHints: { addresses: [{ address: `Jane.Doe@Mail.${domain}`, name: 'Jane Doe' }, { address: `${ben}@TEST.invalid` }, { address: `nobody-${tag}@gmail.com` }] },
            }),
          },
          { op: 'upsert', item: item('mail2', { text: '[[organisation:ACME]] called back' }) },
        ],
        tx,
      )
      expect(await runGraphCompilerPass(compilerDeps(tx), { limit: 50 })).toMatchObject({ compiled: 2, failed: 0 })

      // A named unknown address keys a new person; a member's address keys the member; a bare unknown one nothing.
      const jane = await resolveByIdentifier(tx, 'email', `jane.doe@mail.${domain}`)
      expect(jane).toMatchObject({ kind: 'person', label: 'Jane Doe', memberUserId: null })
      expect((await entityGet(tx, { userId: cara }, jane!.id))!).toMatchObject({
        mentions: 1,
        identifiers: [expect.objectContaining({ kind: 'email', value: `jane.doe@mail.${domain}`, source: 'intake', addedBy: null })],
      })
      expect((await resolveByIdentifier(tx, 'email', `${ben}@test.invalid`))!.memberUserId).toBe(ben)
      expect(await resolveByIdentifier(tx, 'email', `nobody-${tag}@gmail.com`)).toBeNull()

      const orgs = await entityList(tx, { userId: cara }, { kind: 'organisation', limit: 10 })
      const acmeGmbh = orgs.find((o) => o.label === 'Acme GmbH')!
      const acme = orgs.find((o) => o.label === 'ACME')!
      const by = { source: 'person', addedBy: anna }
      expect(await attachIdentifier(tx, acme.id, 'domain', `https://www.${domain}/about`, by)).toMatchObject({ kind: 'domain', value: domain, source: 'person', addedBy: anna })
      // Idempotent for its holder (any host of the domain is the domain).
      expect(await attachIdentifier(tx, acme.id, 'domain', `shop.${domain}`, by)).toMatchObject({ value: domain })
      await expect(attachIdentifier(tx, acmeGmbh.id, 'domain', domain, by)).rejects.toBeInstanceOf(IdentifierTakenError)
      await expect(attachIdentifier(tx, acmeGmbh.id, 'domain', 'gmail.com', by)).rejects.toThrow(/free-mail/)
      await expect(attachIdentifier(tx, acmeGmbh.id, 'email', `x@${domain}`, by)).rejects.toThrow(/keys a person/)
      await expect(attachIdentifier(tx, jane!.id, 'domain', `other-${tag}.com`, by)).rejects.toThrow(/keys an organisation/)

      // A merge carries the identifiers to the survivor: they always key a live entity.
      await mergeEntities(tx, acme.id, acmeGmbh.id)
      expect((await resolveByIdentifier(tx, 'domain', domain))!.id).toBe(acmeGmbh.id)
      expect((await entityGet(tx, { userId: cara }, acme.id))!.identifiers).toEqual([expect.objectContaining({ kind: 'domain', value: domain })])
      await expect(attachIdentifier(tx, acme.id, 'domain', `other-${tag}.com`, by)).rejects.toThrow(/merged into/)
      expect(await entityByIdentifier(tx, { userId: cara }, 'domain', `www.${domain}`)).toMatchObject({ id: acmeGmbh.id, label: 'Acme GmbH', mentions: 2 })

      expect(await detachIdentifier(tx, acmeGmbh.id, 'domain', domain)).toEqual({ entityId: acmeGmbh.id, kind: 'domain', value: domain })
      expect(await resolveByIdentifier(tx, 'domain', domain)).toBeNull()
      await expect(detachIdentifier(tx, acmeGmbh.id, 'domain', domain)).rejects.toThrow(/has no domain/)
    })
  })

  it('ensure (CRM): creates by identifiers on the brain’s path, finds again, a member’s address is the member, a conflict rolls back, a deal by its ref', async () => {
    await inRolledBackTx(async (tx) => {
      const storeOn = (h: AppDatabase): EnsureStore => ({
        ...pgResolverStore(h),
        claim: (entityId, kind, value, opts) => claimIdentifier(h, entityId, kind, value, opts),
        identifiersOf: async (entityId) => (await identifiersOf(h, [entityId])).get(entityId) ?? [],
      })
      // Nested: each attempt is a savepoint inside the rolled-back case.
      const deps: EnsureDeps = { store: storeOn(tx), transaction: (fn) => tx.transaction((t) => fn(storeOn(t as unknown as AppDatabase))), embed: async (label) => bagOfWordsVector(label) }
      const crm = { moduleId: 'crm', by: anna }
      const domain = `ensure-${tag}.com`

      const bob = await ensureEntity(deps, { kind: 'person', identifiers: [{ kind: 'email', value: `Bob@${domain}` }, { kind: 'email', value: `bob.stone@mail.${domain}` }], label: 'Bob Stone' }, crm)
      expect(bob).toMatchObject({ kind: 'person', label: 'Bob Stone', memberUserId: null })
      expect(bob.identifiers.map((i) => [i.value, i.source, i.addedBy]).sort()).toEqual([
        [`bob.stone@mail.${domain}`, 'module:crm', anna],
        [`bob@${domain}`, 'module:crm', anna],
      ])
      expect(await ensureEntity(deps, { kind: 'person', identifiers: [{ kind: 'email', value: `bob@${domain}` }], label: 'Robert' }, crm)).toMatchObject({ id: bob.id, label: 'Bob Stone' })
      // Its name finds it, as a mention would (alias).
      expect((await pgResolverStore(tx).entityByAlias('person', 'bob stone'))?.id).toBe(bob.id)

      // A member's sign-in address is the member.
      expect(await ensureEntity(deps, { kind: 'person', identifiers: [{ kind: 'email', value: `${ben}@test.invalid` }], label: 'Ben' }, crm)).toMatchObject({ memberUserId: ben, label: 'Ben Okafor' })

      // Two entities: a typed conflict, and the new address stays unclaimed.
      const zoe = await ensureEntity(deps, { kind: 'person', identifiers: [{ kind: 'email', value: `zoe@${domain}` }], label: 'Zoe' }, crm)
      await expect(
        ensureEntity(deps, { kind: 'person', identifiers: [{ kind: 'email', value: `bob@${domain}` }, { kind: 'email', value: `zoe@${domain}` }, { kind: 'email', value: `new@${domain}` }], label: 'Both' }, crm),
      ).rejects.toBeInstanceOf(BrainEntityConflictError)
      expect(await resolveByIdentifier(tx, 'email', `new@${domain}`)).toBeNull()
      expect(zoe.id).not.toBe(bob.id)

      // An organisation by its registrable domain; a deal by the module's ref.
      const org = await ensureEntity(deps, { kind: 'organisation', identifiers: [{ kind: 'domain', value: `https://www.${domain}/` }], label: 'Ensure Co' }, crm)
      expect((await resolveByIdentifier(tx, 'domain', domain))?.id).toBe(org.id)
      const deal = await ensureEntity(deps, { kind: 'deal', identifiers: [], label: 'Ensure renewal', ref: `rec-${tag}` }, crm)
      expect(await ensureEntity(deps, { kind: 'deal', identifiers: [], label: 'x', ref: `rec-${tag}` }, crm)).toEqual(deal)
      expect((await pgResolverStore(tx).entityByKey('deal', `module:crm:rec-${tag}`))?.id).toBe(deal.id)
    })
  })

  it('projects into the company_brain AGE graph; a guarded read sees only edges the reader may read', async () => {
    await inRolledBackTx(async (tx) => {
      const run = dbCypherRunner(tx)
      const p = ageProjection(run)
      const e = (id: string) => ({ id: `${id}_${tag}`, kind: 'project', label: id })
      await p.upsertContent({ contentId: `c1_${tag}`, itemId: 'i1', accessKeys: ['*'], entities: [e('x'), e('y')], activity: [] })
      await p.upsertContent({ contentId: `c2_${tag}`, itemId: 'i2', accessKeys: [`u:${ben}`], entities: [e('x')], activity: [{ actorEntityId: `x_${tag}`, verb: 'depends_on', objectEntityId: `y_${tag}` }] })
      // AGE has no any(): the access check unwinds the edge's keys.
      const q = 'MATCH (c:Content)-[r:MENTIONS]->(x:Entity {id: $eid}) UNWIND r.access_keys AS k WITH c, k WHERE k IN $reader_keys RETURN DISTINCT c.id'
      const asCara = await runCompanyBrainRead(run, [`u:${cara}`, '*'], q, { eid: `x_${tag}`, reader_keys: [`u:${cara}`, '*'] }, 'id agtype')
      const asBen = await runCompanyBrainRead(run, [`u:${ben}`, '*'], q, { eid: `x_${tag}`, reader_keys: [`u:${ben}`, '*'] }, 'id agtype')
      expect(asCara).toHaveLength(1)
      expect(asBen).toHaveLength(2)
      await p.removeContent(`c2_${tag}`)
      expect(await runCompanyBrainRead(run, [`u:${ben}`, '*'], q, { eid: `x_${tag}`, reader_keys: [`u:${ben}`, '*'] }, 'id agtype')).toHaveLength(1)
    })
  })
})
