import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'
import { readCatalog, readVectorColumns } from './catalog'
import { planCompanyExport, type TablePlan } from './plan'
import { COMPANY_EXPORT_EXCLUDED_SCHEMAS, COMPANY_EXPORT_RULES } from './rules'
import { emptyStandardReport, standardExportFiles } from './standard'
import { liveStandardSource } from './standard-live'

/**
 * The "everything" guard (plan/phase-export.md §2) against the migrated test
 * database: every table and column there has a rule, and every planned query
 * runs. A migration that adds a table or a column to a table with private rows
 * fails here until it is classified in rules.ts.
 */

const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL
const sql = url ? postgres(url, { max: 1 }) : null
afterAll(async () => {
  await sql?.end()
})

const rowsPlan = (plan: TablePlan[], table: string) => {
  const p = plan.find((x) => x.table === table)
  if (!p || p.export !== 'rows') throw new Error(`${table} is not exported`)
  return p
}

class Rollback extends Error {}

describe.skipIf(!sql)('company export rules against the database', () => {
  it('classify every table and every column, and every planned query runs', async () => {
    const plan = planCompanyExport(await readCatalog(sql!), COMPANY_EXPORT_RULES, COMPANY_EXPORT_EXCLUDED_SCHEMAS)
    for (const p of plan) {
      if (p.export !== 'rows') continue
      await expect(sql!.unsafe(`${p.sql} LIMIT 1`), p.table).resolves.toBeDefined()
    }
  })

  it('a DM’s message is metadata only; a channel message is in full', async () => {
    const plan = planCompanyExport(await readCatalog(sql!), COMPANY_EXPORT_RULES, COMPANY_EXPORT_EXCLUDED_SCHEMAS)
    const messages = rowsPlan(plan, 'messages')
    const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
    let seen: Record<string, unknown>[] = []
    await sql!
      .begin(async (tx) => {
        const uid = `export_spec_${suffix}`
        await tx`INSERT INTO "user" (id, name, email) VALUES (${uid}, 'Spec', ${`${uid}@test.local`})`
        const [dm] = await tx`INSERT INTO message_conversations (kind, private, dm_key, created_by) VALUES ('dm', true, ${`dm:${suffix}`}, ${uid}) RETURNING id`
        const [ch] = await tx`INSERT INTO message_conversations (kind, name, created_by) VALUES ('channel', ${`general-${suffix}`}, ${uid}) RETURNING id`
        await tx`INSERT INTO messages (conversation_id, author_id, body) VALUES (${dm.id}, ${uid}, 'the dm body'), (${ch.id}, ${uid}, 'the channel body')`
        seen = (await tx.unsafe(`${messages.sql} WHERE t.author_id = '${uid}' ORDER BY t.body`)).map((r) => r.row)
        throw new Rollback()
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e
      })
    expect(seen).toHaveLength(2)
    const [channel, dm] = seen
    expect(channel).toMatchObject({ body: 'the channel body' })
    expect(dm).toMatchObject({ _private: true })
    expect(dm).not.toHaveProperty('body')
    expect(Object.keys(dm).sort()).toEqual(
      ['_private', 'author_id', 'conversation_id', 'created_at', 'deleted_at', 'edited_at', 'id', 'parent_id', 'reply_to_id'].sort(),
    )
  })

  it('a company-visible calendar event is in full; a busy or private one is metadata only', async () => {
    const plan = planCompanyExport(await readCatalog(sql!), COMPANY_EXPORT_RULES, COMPANY_EXPORT_EXCLUDED_SCHEMAS)
    const events = rowsPlan(plan, 'calendar_events')
    const uid = `export_cal_${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
    let seen: Record<string, unknown>[] = []
    await sql!
      .begin(async (tx) => {
        await tx`INSERT INTO "user" (id, name, email) VALUES (${uid}, 'Spec', ${`${uid}@test.local`})`
        for (const visibility of ['company', 'busy', 'private']) {
          await tx`INSERT INTO calendar_events (owner_id, title, notes, starts_at, ends_at, time_zone, visibility, created_by)
            VALUES (${uid}, ${`${visibility} meeting`}, 'the notes', now(), now(), 'UTC', ${visibility}, ${uid})`
        }
        seen = (await tx.unsafe(`${events.sql} WHERE t.owner_id = '${uid}' ORDER BY t.visibility`)).map((r) => r.row)
        throw new Rollback()
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e
      })
    const [busy, company, priv] = seen
    expect(company).toMatchObject({ title: 'company meeting', notes: 'the notes' })
    for (const row of [busy, priv]) {
      expect(row).toMatchObject({ _private: true })
      expect(row).not.toHaveProperty('title')
      expect(row).not.toHaveProperty('notes')
    }
  })

  it('open formats: shared mail as .eml, personal mailboxes left out, private events as times only, contacts as vCard', async () => {
    const uid = `export_std_${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
    const files = new Map<string, string>()
    const report = emptyStandardReport()
    await sql!
      .begin(async (tx) => {
        await tx`INSERT INTO "user" (id, name, email) VALUES (${uid}, 'Spec', ${`${uid}@test.local`})`
        const [shared] = await tx`INSERT INTO mailboxes (kind, display_name, created_by) VALUES ('shared', ${`sales-${uid}`}, ${uid}) RETURNING id`
        const [personal] = await tx`INSERT INTO mailboxes (kind, owner_user_id, display_name, created_by) VALUES ('personal', ${uid}, ${`me-${uid}`}, ${uid}) RETURNING id`
        for (const [mb, subject] of [[shared.id, 'Shared offer'], [personal.id, 'Personal secret']]) {
          await tx`INSERT INTO inbox_messages (mailbox_id, folder, thread_id, "from", subject, snippet, text_body, received_at, size_bytes)
            VALUES (${mb}, 'sent', gen_random_uuid(), ${tx.json({ name: 'Spec', address: `${uid}@test.local` })}, ${subject}, '', ${`${subject} body`}, now(), 10)`
        }
        for (const visibility of ['company', 'private']) {
          await tx`INSERT INTO calendar_events (owner_id, title, notes, starts_at, ends_at, time_zone, visibility, created_by)
            VALUES (${uid}, ${`${visibility} meeting`}, 'the notes', now(), now() + interval '1 hour', 'UTC', ${visibility}, ${uid})`
        }
        await tx`INSERT INTO contacts (name, created_by, created_by_kind, channels) VALUES (${`Contact ${uid}`}, ${uid}, 'user', ${tx.json([{ type: 'email', value: 'c@x.test' }])})`
        for await (const e of standardExportFiles(liveStandardSource(tx as unknown as postgres.Sql), report)) {
          const parts: Uint8Array[] = []
          for await (const c of e.open()) parts.push(c)
          files.set(e.path, Buffer.concat(parts).toString('utf8'))
        }
        throw new Rollback()
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e
      })
    const paths = [...files.keys()]
    const eml = paths.filter((p) => p.startsWith(`mail/sales-${uid}/sent/`))
    expect(eml).toHaveLength(1)
    expect(files.get(eml[0])).toContain('Subject: Shared offer')
    expect(paths.some((p) => p.includes(`me-${uid}`))).toBe(false)
    expect([...files.values()].some((v) => v.includes('Personal secret'))).toBe(false)
    const ics = files.get(`calendar/${uid}@test.local.ics`)!
    expect(ics).toContain('SUMMARY:company meeting')
    expect(ics).not.toContain('private meeting')
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2)
    expect(files.get('contacts/contacts.vcf')).toContain(`FN:Contact ${uid}`)
  })

  it('a secret column never appears in the exported row', async () => {
    const plan = planCompanyExport(await readCatalog(sql!), COMPANY_EXPORT_RULES, COMPANY_EXPORT_EXCLUDED_SCHEMAS)
    const account = rowsPlan(plan, 'account')
    expect(account.sql).toContain(`- 'password'`)
    expect(account.sql).toContain(`- 'refresh_token'`)
  })
})

describe.skipIf(!sql)('a full company export of the test database', () => {
  it('streams every table into a zip a standard unzip reads, private rows without content', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { unzipSync, strFromU8 } = await import('fflate')
    const { buildCompanyExport } = await import('./run')
    const { cursorRows } = await import('./catalog')
    const dir = mkdtempSync(join(tmpdir(), 'ee-full-export-'))
    try {
      const file = join(dir, 'export.zip')
      const { manifest } = await buildCompanyExport(
        {
          file,
          rules: COMPANY_EXPORT_RULES,
          excludedSchemas: COMPANY_EXPORT_EXCLUDED_SCHEMAS,
          company: { name: 'Test Co' },
          appVersion: 'test',
          requestedBy: 'spec',
          now: () => new Date(),
          embedding: { model: 'spec/embedding-model', dimensions: 1536 },
        },
        {
          catalog: () => readCatalog(sql!),
          vectorColumns: () => readVectorColumns(sql!),
          rows: (q) => cursorRows(sql!, q, 200),
          files: async function* () {},
          openEnvelope: async () => null,
          standard: (report) => standardExportFiles(liveStandardSource(sql!), report),
          apps: async () => [],
          appDatabase: async () => null,
        },
      )
      const zip = unzipSync(readFileSync(file))
      for (const t of manifest.tables) {
        const lines = strFromU8(zip[`data/${t.table}.jsonl`]).split('\n').filter(Boolean)
        expect(lines.length, t.table).toBe(t.rows)
      }
      const thoughts = strFromU8(zip['data/thought.jsonl']).split('\n').filter(Boolean).map((l) => JSON.parse(l))
      for (const row of thoughts.filter((r) => r._private)) {
        expect(row).not.toHaveProperty('raw_text')
        expect(row).not.toHaveProperty('raw_text_encrypted')
        expect(row).not.toHaveProperty('embedding')
      }
      // Owner decision 2026-12-04: embeddings were left out as derived; they are now included with a model manifest.
      const vectorTables = manifest.vectors.tables.map((t) => t.table)
      expect(vectorTables).toEqual(expect.arrayContaining(['thought', 'canonical_entity', 'temporal_event', 'brain_wiki_page_embedding']))
      for (const t of manifest.vectors.tables) expect(t).toMatchObject({ model: 'spec/embedding-model' })
      expect(zip['data/brain_wiki_page_embedding.jsonl']).toBeDefined()
      expect(manifest.excluded.map((e) => e.table)).not.toContain('brain_wiki_page_embedding')
      expect(JSON.parse(strFromU8(zip['manifest.json'])).tables.length).toBe(manifest.tables.length)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
