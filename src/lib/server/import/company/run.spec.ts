import type { ForeignKey } from './order'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { StreamingArchive } from '$lib/server/export/company/archive'
import type { CompanyExportManifest } from '$lib/server/export/company/run'
import { importCompany, ImportRefusedError, type ImportPorts, type TargetCatalog } from './run'
import { InstallNotEmptyError } from './tables'
import { readZipIndex } from './zip-reader'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const EVENT = { ledger: 'invoices', seq: 1, actor: { id: 'old-ada', name: 'Ada' }, hash: 'h' }
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'

const data: Record<string, object[]> = {
  user: [
    { id: 'old-ada', name: 'Ada', email: 'ada@old.test', kind: 'human', role: 'owner' },
    { id: 'cw-1', name: 'Scout', email: 'scout@coworker', kind: 'coworker', role: 'member' },
  ],
  kernel_principals: [{ id: 'old-ada', kind: 'human' }, { id: 'cw-1', kind: 'agent' }],
  contacts: [{ id: 'c1', name: 'Grace', created_by: 'old-ada', access: ['user:old-ada'] }],
  thought: [{ id: 't1', user_id: 'old-ada', raw_text: 'ship it', raw_text_encrypted: null, embedding: '[0.1]', lexical_tsv: 'x', _unsealed: { raw_text: '[task]' } }],
  drive_folder: [
    { id: 'f2', parent_id: 'f1', name: 'Sub' },
    { id: 'f1', parent_id: null, name: 'Top' },
  ],
  github_connection: [{ id: 'g1' }],
  github_connected_repos: [{ id: 'r1', connection_id: 'g1' }],
  ledger_events: [EVENT],
}

function manifest(over: Partial<CompanyExportManifest> = {}): CompanyExportManifest {
  return {
    format: 3,
    appVersion: '0.9.0',
    company: 'Acme',
    exportedAt: '2026-12-15T00:00:00Z',
    requestedBy: 'old-ada',
    tables: Object.entries(data).map(([table, rows]) => ({
      table,
      rows: rows.length,
      privateRows: 0,
      secretColumns: table === 'github_connection' ? ['sealed_credentials'] : [],
    })),
    excluded: [],
    vectors: { model: 'm1', dimensions: 1, tables: [{ table: 'thought', model: 'm1', columns: [{ column: 'embedding', dimensions: 1 }] }] },
    formats: { mailboxes: [], personalMailboxesLeftOut: 0, blockedAttachments: 0, calendars: 0, events: 0, privateEvents: 0, contacts: 0 },
    apps: [],
    entries: [],
    ...over,
  }
}

async function archive(m: CompanyExportManifest): Promise<string> {
  const d = mkdtempSync(join(tmpdir(), 'ee-import-run-'))
  dirs.push(d)
  const file = join(d, 'export.zip')
  const a = new StreamingArchive(file)
  for (const [t, rows] of Object.entries(data)) await a.addText(`data/${t}.jsonl`, jsonl(rows))
  await a.addText(`files/blobs/drive/${sha('bytes')}`, 'bytes')
  await a.addText('files/drive/Top/plan.txt', 'the plan')
  await a.addText('manifest.json', JSON.stringify(m))
  await a.finish()
  return file
}

const col = (name: string, o: Partial<{ generated: boolean; nullable: boolean; hasDefault: boolean }> = {}) => ({
  name,
  generated: false,
  nullable: true,
  hasDefault: false,
  ...o,
})
const target: TargetCatalog = {
  tables: {
    user: { columns: ['id', 'name', 'email', 'kind', 'role'].map((c) => col(c)), primaryKey: ['id'] },
    kernel_principals: { columns: ['id', 'kind'].map((c) => col(c)), primaryKey: ['id'] },
    contacts: { columns: ['id', 'name', 'created_by', 'access'].map((c) => col(c)), primaryKey: ['id'] },
    thought: {
      columns: [col('id'), col('user_id'), col('raw_text'), col('raw_text_encrypted'), col('embedding'), col('lexical_tsv', { generated: true })],
      primaryKey: ['id'],
    },
    drive_folder: { columns: ['id', 'parent_id', 'name'].map((c) => col(c)), primaryKey: ['id'] },
    github_connection: { columns: [col('id'), col('sealed_credentials', { nullable: false })], primaryKey: ['id'] },
    github_connected_repos: { columns: ['id', 'connection_id'].map((c) => col(c)), primaryKey: ['id'] },
    ledger_events: { columns: ['ledger', 'seq', 'actor', 'hash'].map((c) => col(c)), primaryKey: ['ledger', 'seq'] },
  },
  fks: [
    { name: 'folder_parent', table: 'drive_folder', columns: ['parent_id'], refTable: 'drive_folder', refColumns: ['id'], nullable: true },
    { name: 'repo_conn', table: 'github_connected_repos', columns: ['connection_id'], refTable: 'github_connection', refColumns: ['id'], nullable: false },
  ] satisfies ForeignKey[],
}

function fakePorts(over: Partial<ImportPorts> = {}) {
  const written: Record<string, Record<string, unknown>[]> = {}
  const relinked: Record<string, Record<string, unknown>[]> = {}
  const blobs: Record<string, string[]> = {}
  const ports: ImportPorts = {
    target: async () => target,
    embedding: async () => ({ model: 'm1', dimensions: 1 }),
    contentInUse: async () => [],
    insert: async (table, rows) => {
      // github_connection is never written, so a repo pointing at it is an orphan.
      const orphans = rows.flatMap((r, index) => (table === 'github_connected_repos' ? [{ index, refTable: 'github_connection' }] : []))
      const ok = rows.filter((_, i) => !orphans.some((o) => o.index === i))
      ;(written[table] ??= []).push(...ok)
      return { inserted: ok.length, orphans, duplicates: [] }
    },
    relink: async (table, _fk, _pk, rows) => {
      ;(relinked[table] ??= []).push(...rows)
      return { linked: rows.length, unlinked: 0 }
    },
    seal: async ({ userId, table, column, plaintext }) => `sealed(${userId}|${table}|${column}|${plaintext})`,
    putBlob: async (store, chunks) => {
      const parts: Uint8Array[] = []
      for await (const c of chunks) parts.push(c)
      const s = createHash('sha256').update(Buffer.concat(parts)).digest('hex')
      ;(blobs[store] ??= []).push(s)
      return s
    },
    queueReembed: async () => {},
    reembedding: async () => ({}),
    progress: async () => {},
    finish: async () => {},
    rebuildGraph: async () => ({ contents: 0, entities: 0 }),
    ...over,
  }
  return { ports, written, relinked, blobs }
}

async function run(over: Partial<ImportPorts> = {}, m = manifest()) {
  const file = await archive(m)
  const f = fakePorts(over)
  const report = await importCompany({ file, index: await readZipIndex(file), manifest: m, people: { 'old-ada': 'new-ada' } }, f.ports)
  return { ...f, report }
}

describe('importCompany', () => {
  it('keeps people’s own user and principal rows, writes AI co-workers’, and rewrites every person id to its member', async () => {
    const { written, report } = await run()
    expect(written.user).toEqual([{ id: 'cw-1', name: 'Scout', email: 'scout@coworker', kind: 'coworker', role: 'member' }])
    expect(written.kernel_principals).toEqual([{ id: 'cw-1', kind: 'agent' }])
    expect(written.contacts).toEqual([{ id: 'c1', name: 'Grace', created_by: 'new-ada', access: ['user:new-ada'] }])
    expect(report.keptOwn).toEqual(expect.arrayContaining([{ table: 'user', rows: 1 }, { table: 'kernel_principals', rows: 1 }]))
  })

  it('writes ledger events exactly as they were: a rewritten id would break their hash chain', async () => {
    const { written } = await run()
    expect(written.ledger_events).toEqual([EVENT])
  })

  it('seals opened texts again with this install’s key for the member, leaves generated columns out, and reuses vectors of the same model', async () => {
    const { written, report } = await run()
    expect(written.thought).toEqual([
      { id: 't1', user_id: 'new-ada', raw_text: '[task]', raw_text_encrypted: 'sealed(new-ada|thought|raw_text|ship it)', embedding: '[0.1]' },
    ])
    expect(report.vectors).toMatchObject({ reused: 1, reembed: 0, tables: [{ table: 'thought', action: 'reuse' }] })
  })

  it('re-embeds when this install embeds with another model', async () => {
    const queued: Record<string, unknown>[] = []
    const { written, report } = await run({ embedding: async () => ({ model: 'm2', dimensions: 1 }), queueReembed: async (_t, rows) => void queued.push(...rows) })
    expect(written.thought[0].embedding).toBeNull()
    expect(queued).toHaveLength(1)
    expect(report.vectors).toMatchObject({ reused: 0, reembed: 1 })
  })

  it('reports what the re-embed jobs will embed again, per table', async () => {
    const { report } = await run({ embedding: async () => ({ model: 'm2', dimensions: 1 }), reembedding: async () => ({ thought: 1, brain_entity: 0 }) })
    expect(report.reembedding).toEqual({ thought: { queued: 1, done: 0 } })
  })

  it('rebuilds the company graph from the imported rows as the very last step', async () => {
    const steps: string[] = []
    const { report } = await run({
      putBlob: async (_s, chunks) => {
        const parts: Uint8Array[] = []
        for await (const c of chunks) parts.push(c)
        steps.push('blob')
        return createHash('sha256').update(Buffer.concat(parts)).digest('hex')
      },
      finish: async () => void steps.push('finish'),
      rebuildGraph: async () => {
        steps.push('graph')
        return { contents: 4, entities: 9 }
      },
    })
    expect(steps.at(-1)).toBe('graph')
    expect(steps.indexOf('finish')).toBeLessThan(steps.indexOf('graph'))
    expect(report.graph).toEqual({ contents: 4, entities: 9 })
  })

  it('a failed graph rebuild fails the import, loudly', async () => {
    await expect(run({ rebuildGraph: async () => Promise.reject(new Error('age down')) })).rejects.toThrow('age down')
  })

  it('writes a self-referencing table with its key empty first, then sets it', async () => {
    const { written, relinked } = await run()
    expect(written.drive_folder.map((r) => r.parent_id)).toEqual([null, null])
    expect(relinked.drive_folder).toEqual([{ id: 'f2', parent_id: 'f1' }])
  })

  it('lists rows whose required secret was not exported, and what depends on them, under reconnect', async () => {
    const { written, report } = await run()
    expect(written.github_connection).toBeUndefined()
    expect(report.reconnect).toEqual(
      expect.arrayContaining([
        { table: 'github_connection', rows: 1, reason: expect.stringContaining('sealed_credentials') },
        { table: 'github_connected_repos', rows: 1, reason: expect.stringContaining('depends on github_connection') },
      ]),
    )
  })

  it('puts files back into their blob stores under the same sha256 names', async () => {
    const { blobs, report } = await run()
    expect(blobs.drive.sort()).toEqual([sha('bytes'), sha('the plan')].sort())
    expect(report.files).toBe(2)
  })

  it('refuses an install that already holds company content, naming the tables', async () => {
    await expect(run({ contentInUse: async () => ['contacts', 'thought'] })).rejects.toThrow(InstallNotEmptyError)
    await expect(run({ contentInUse: async () => ['contacts'] })).rejects.toThrow(/contacts/)
  })

  it('refuses an export of another format', async () => {
    await expect(run({}, manifest({ format: 2 }))).rejects.toThrow(ImportRefusedError)
  })
})
