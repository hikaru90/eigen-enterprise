import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { ExportPlanError, type TableRule } from './plan'
import { buildCompanyExport, type CompanyExportPorts } from './run'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function tmpFile(): string {
  const d = mkdtempSync(join(tmpdir(), 'ee-company-export-'))
  dirs.push(d)
  return join(d, 'export.zip')
}

const rules: Record<string, TableRule> = {
  contact: { export: 'private-as-meta', privateWhen: 'NOT t.shared', meta: ['id', 'owner_id'], content: ['name'], secret: [] },
  session: { export: 'excluded', reason: 'sign-in sessions' },
  llm_key: { export: 'full', secret: ['api_key'] },
}

/** Rows the fake database "returns" per table (as the planned SELECT would shape them). */
function ports(over: Partial<CompanyExportPorts> = {}): CompanyExportPorts {
  const byTable: Record<string, Record<string, unknown>[]> = {
    contact: [{ id: 'c1', owner_id: 'u1', name: 'Ada' }, { id: 'c2', owner_id: 'u2', _private: true }],
    llm_key: [{ id: 'k1', provider: 'openrouter' }],
  }
  return {
    catalog: async () => ({ contact: ['id', 'owner_id', 'name'], session: ['id'], llm_key: ['id', 'provider', 'api_key'], 'cron.job': ['jobid'] }),
    vectorColumns: async () => ({ contact: [{ column: 'embedding', dimensions: 1536 }], session: [{ column: 'embedding', dimensions: 1536 }] }),
    rows: async function* (sql) {
      const table = /FROM "([a-z_]+)"/.exec(sql)![1]
      yield byTable[table].map((row) => ({ row }))
    },
    files: async function* () {
      yield { path: 'drive/Team/plan.txt', open: async function* () { yield new TextEncoder().encode('the plan') } }
    },
    openEnvelope: async () => null,
    standard: async function* () {},
    apps: async () => [],
    appDatabase: async () => null,
    ...over,
  }
}

const bytesOf = (s: string) =>
  async function* () {
    yield new TextEncoder().encode(s)
  }

const input = (file: string) => ({
  file,
  rules,
  excludedSchemas: { cron: 'server plumbing' },
  company: { name: 'Acme' },
  appVersion: '0.5.38',
  requestedBy: 'u1',
  now: () => new Date('2026-11-23T12:00:00Z'),
  embedding: { model: 'openai/text-embedding-3-small', dimensions: 1536 },
})

describe('buildCompanyExport', () => {
  it('writes every table, the files, README, RECONNECT and a manifest that lists every entry', async () => {
    const file = tmpFile()
    const { manifest, bytes } = await buildCompanyExport(input(file), ports())
    const zip = unzipSync(readFileSync(file))

    expect(Object.keys(zip).sort()).toEqual(
      ['README.md', 'RECONNECT.md', 'data/contact.jsonl', 'data/llm_key.jsonl', 'files/drive/Team/plan.txt', 'manifest.json'].sort(),
    )
    expect(strFromU8(zip['data/contact.jsonl']).trim().split('\n').map((l) => JSON.parse(l))).toEqual([
      { id: 'c1', owner_id: 'u1', name: 'Ada' },
      { id: 'c2', owner_id: 'u2', _private: true },
    ])
    expect(strFromU8(zip['files/drive/Team/plan.txt'])).toBe('the plan')
    expect(manifest.tables).toEqual([
      { table: 'contact', rows: 2, privateRows: 1, secretColumns: [] },
      { table: 'llm_key', rows: 1, privateRows: 0, secretColumns: ['api_key'] },
    ])
    expect(manifest.excluded).toEqual([
      { table: 'session', reason: 'sign-in sessions' },
      { table: 'cron.job', reason: 'server plumbing' },
    ])
    const written = JSON.parse(strFromU8(zip['manifest.json']))
    expect(written.entries.map((e: { path: string }) => e.path)).toEqual([
      'data/contact.jsonl', 'data/llm_key.jsonl', 'files/drive/Team/plan.txt', 'README.md', 'RECONNECT.md',
    ])
    expect(strFromU8(zip['RECONNECT.md'])).toContain('`llm_key` (1 rows): `api_key`')
    expect(strFromU8(zip['README.md'])).toContain('- `session`: sign-in sessions')
    expect(bytes).toBe(readFileSync(file).byteLength)
  })

  it('vectors are included with a model manifest: the embedding model and dimensions per exported table', async () => {
    const file = tmpFile()
    const { manifest } = await buildCompanyExport(input(file), ports())
    const zip = unzipSync(readFileSync(file))
    expect(manifest.vectors).toEqual({
      model: 'openai/text-embedding-3-small',
      dimensions: 1536,
      tables: [{ table: 'contact', model: 'openai/text-embedding-3-small', columns: [{ column: 'embedding', dimensions: 1536 }] }],
    })
    expect(JSON.parse(strFromU8(zip['manifest.json'])).vectors).toEqual(manifest.vectors)
    expect(strFromU8(zip['README.md'])).toContain('openai/text-embedding-3-small, 1536 dimensions')
  })

  it('adds the open formats and each website app’s database dump, and lists them in the manifest', async () => {
    const file = tmpFile()
    const { manifest } = await buildCompanyExport(
      input(file),
      ports({
        standard: async function* (report) {
          report.mailboxes.push({ id: 'mb', path: 'mail/sales@acme.test', messages: 1, attachments: 1 })
          report.contacts = 1
          yield { path: 'mail/sales@acme.test/inbox/1.eml', open: bytesOf('Subject: hi\r\n\r\nhi') }
          yield { path: 'mail/sales@acme.test/attachments/a1/x.pdf', open: bytesOf('%PDF'), store: true }
          yield { path: 'contacts/contacts.vcf', open: bytesOf('BEGIN:VCARD') }
        },
        apps: async () => ['shop', 'landing'],
        appDatabase: async (app) => (app === 'shop' ? bytesOf('CREATE TABLE orders ();\n')() : null),
      }),
    )
    const zip = unzipSync(readFileSync(file))
    expect(strFromU8(zip['mail/sales@acme.test/attachments/a1/x.pdf'])).toBe('%PDF')
    expect(strFromU8(zip['apps/shop/database.sql'])).toBe('CREATE TABLE orders ();\n')
    expect(manifest.apps).toEqual([
      { app: 'shop', database: 'apps/shop/database.sql' },
      { app: 'landing', database: null, reason: 'the app declares no database' },
    ])
    expect(manifest.format).toBe(2)
    expect(manifest.formats.contacts).toBe(1)
    const written = JSON.parse(strFromU8(zip['manifest.json']))
    for (const p of ['mail/sales@acme.test/inbox/1.eml', 'contacts/contacts.vcf', 'apps/shop/database.sql']) {
      expect(written.entries.find((e: { path: string }) => e.path === p)?.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
    const readme = strFromU8(zip['README.md'])
    expect(readme).toContain('1 messages in 1 mailboxes')
    expect(readme).toContain('- app `landing`: the app declares no database')
  })

  it('writes company-sealed texts as plaintext and leaves private rows unopened', async () => {
    const file = tmpFile()
    const r: Record<string, TableRule> = {
      thought: { export: 'private-as-meta', privateWhen: 'x', meta: ['id', 'user_id'], content: ['raw_text', 'raw_text_encrypted'], secret: [] },
    }
    const opened: string[] = []
    const { manifest } = await buildCompanyExport(
      { ...input(file), rules: r, excludedSchemas: {} },
      ports({
        catalog: async () => ({ thought: ['id', 'user_id', 'raw_text', 'raw_text_encrypted'] }),
        vectorColumns: async () => ({}),
        rows: async function* () {
          yield [
            { row: { id: 't1', user_id: 'u1', raw_text: '', raw_text_encrypted: 'company:the task' } },
            { row: { id: 't2', user_id: 'u2', _private: true } },
          ]
        },
        openEnvelope: async ({ ciphertext }) => {
          opened.push(ciphertext)
          return ciphertext.slice(8)
        },
      }),
    )
    const zip = unzipSync(readFileSync(file))
    expect(strFromU8(zip['data/thought.jsonl']).trim().split('\n').map((l) => JSON.parse(l))).toEqual([
      { id: 't1', user_id: 'u1', raw_text: 'the task' },
      { id: 't2', user_id: 'u2', _private: true },
    ])
    expect(opened).toEqual(['company:the task'])
    expect(manifest.tables[0]).toMatchObject({ unsealed: 1, stillSealed: 0 })
  })

  it('fails loud (no archive) when an app database dump is cut off', async () => {
    const file = tmpFile()
    const p = ports({
      apps: async () => ['shop'],
      appDatabase: async () =>
        (async function* () {
          yield new TextEncoder().encode('CREATE')
          throw new Error('the database dump of shop was cut off')
        })(),
    })
    await expect(buildCompanyExport(input(file), p)).rejects.toThrow('cut off')
    expect(existsSync(file)).toBe(false)
  })

  it('refuses before writing anything when a table has no rule', async () => {
    const file = tmpFile()
    const p = ports({ catalog: async () => ({ contact: ['id', 'owner_id', 'name'], session: ['id'], llm_key: ['id', 'provider', 'api_key'], brand_new: ['id'] }) })
    await expect(buildCompanyExport(input(file), p)).rejects.toBeInstanceOf(ExportPlanError)
    expect(existsSync(file)).toBe(false)
  })

  it('fails loud when reading a table fails', async () => {
    const p = ports({
      rows: async function* () {
        yield* []
        throw new Error('connection lost')
      },
    })
    const file = tmpFile()
    await expect(buildCompanyExport(input(file), p)).rejects.toThrow('connection lost')
    expect(existsSync(file)).toBe(false)
  })
})
