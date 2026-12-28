import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reportToBrain } from '$lib/server/brain/intake/port'
import type { BrainAudience } from '$lib/server/brain/intake/types'
import { renderPage } from '$lib/server/brain/wiki/markdown'
import { writePage } from '$lib/server/brain/wiki/store'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { companyKnowledge } from './company-knowledge'
import { BRAIN_PRIVACY_OFF } from '$lib/server/privacy/brain'

/** What a prepared reply may know: only what the whole company may read (test DB, rolled back). */

const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

describe.skipIf(!url)('company knowledge for prepared replies (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
  })
  afterAll(() => sql.end())

  it('finds the shared page; a person’s private note and a direct message on the same words never show up', async () => {
    const run = db.transaction(async (raw) => {
      const tx = raw as unknown as AppDatabase
      await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('brain-wiki-pg-spec'))`)
      for (const t of ['citation', 'revision', 'page_embedding', 'page']) await tx.execute(dsql.raw(`delete from brain_wiki_${t}`))
      const tag = randomUUID()
      const items: Array<[string, BrainAudience]> = [
        ['memo', { kind: 'company' }],
        ['note', { kind: 'owner' }],
        ['dm', { kind: 'members', userIds: ['ana', 'sam'] }],
      ]
      await reportToBrain(
        items.map(([id, audience]) => ({
          op: 'upsert' as const,
          item: { sourceModule: 'memory', sourceKind: 'note', sourceId: `${id}-${tag}`, version: 1, ownerUserId: 'ana', audience, title: 'Acme pricing', text: id === 'memo' ? 'A seat costs 30 EUR per month.' : 'SECRET Acme pays 10 EUR per seat.', occurredAt: new Date(), ref: '/x' },
        })),
        tx,
      )
      const [memo] = await tx.execute<{ id: string }>(dsql`select id from brain_item where source_id = ${`memo-${tag}`}`)
      await writePage(tx, {
        slug: 'outcome/pricing',
        kind: 'outcome',
        title: 'Pricing',
        indexLine: 'What a seat costs.',
        body: renderPage('Pricing', [{ anchor: 'facts', heading: 'Facts', text: 'A seat costs 30 EUR per month.', cites: [memo!.id] }]),
        entityKey: null,
        cause: 'ingest',
        item: null,
        runId: randomUUID(),
        costUsd: null,
      })
      const pages = await companyKnowledge(tx, 'Acme pricing per seat', async () => Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0)), BRAIN_PRIVACY_OFF)
      expect(pages.map((p) => p.title)).toEqual(['Pricing'])
      expect(JSON.stringify(pages)).not.toContain('SECRET')
      throw new Rollback()
    })
    await expect(run).rejects.toBeInstanceOf(Rollback)
  })

  it('reads the wiki only, never a search that takes a person', () => {
    const source = readFileSync(join(import.meta.dirname, 'company-knowledge.ts'), 'utf8')
    expect([...source.matchAll(/from '([^']+)'/g)].map((m) => m[1])).toEqual(['$lib/server/brain/wiki/read', '$lib/server/brain/wiki/search', '$lib/server/db/context', '$lib/server/privacy/brain'])
  })
})
