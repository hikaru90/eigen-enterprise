import { stat } from 'node:fs/promises'
import { adoptedTableNames } from '$lib/server/module-db-adopt'
import { StreamingArchive, type ArchiveEntry } from './archive'
import { safeSegment } from './paths'
import { planCompanyExport, type Catalog, type TablePlan, type TableRule } from './plan'
import { emptyStandardReport, type StandardEntry, type StandardReport } from './standard'
import { SEALED_COLUMNS, unsealRow, type OpenEnvelope, type UnsealCount } from './unseal'
import { vectorManifest, type EmbeddingIdentity, type VectorColumns, type VectorManifest } from './vectors'

/**
 * Builds the company export archive (plan/phase-export.md §3, X1): every
 * table of the company database as JSON Lines under `data/` (private rows left
 * out, secrets never, company-sealed texts opened), the
 * company's files under `files/`, the same mail, calendars and contacts in
 * open standard formats (`mail/` .eml + attachments, `calendar/` .ics,
 * `contacts/` .vcf — standard.ts), every website app's own database as plain
 * SQL under `apps/`, and a manifest, README and RECONNECT list. Ports keep it
 * testable without the app.
 */

/**
 * 2: adds mail/, calendar/, contacts/, apps/ and opened company-sealed texts.
 * 3: private rows are left out entirely (no metadata rows, no `_private`); opened rows carry
 *    `_unsealed`; the company brain (brain_item, brain_content, brain_entity, message_embeddings…)
 *    travels with its vectors. The import (src/lib/server/import/company/) reads only format 3.
 */
export const COMPANY_EXPORT_FORMAT = 3

export type ExportFile = {
  /** Path inside `files/`, e.g. `drive/Team/Plan.pdf`. */
  path: string
  open(): AsyncIterable<Uint8Array>
}

export type CompanyExportPorts = {
  /** Every table of the company database with its columns, catalog order. */
  catalog(): Promise<Catalog>
  /** Columns modules marked private in their own tables: left out. */
  privateColumns: () => Promise<Record<string, string[]>>
  /** Every pgvector column with its declared dimensions (for the vector manifest). */
  vectorColumns(): Promise<VectorColumns>
  /** Streams the planned SELECT's `row` column in batches. */
  rows(sql: string): AsyncIterable<readonly Record<string, unknown>[]>
  /** The company's files the export carries (private ones already left out). */
  files(): AsyncIterable<ExportFile>
  /** Opens a company-sealed envelope (null: sealed with a member's own key). */
  openEnvelope: OpenEnvelope
  /** Mail, calendars and contacts in open formats (standard.ts), filling `report` as it streams. */
  standard(report: StandardReport): AsyncIterable<StandardEntry>
  /** Every website app (ee app workload) by name. */
  apps(): Promise<string[]>
  /** An app's own database as plain SQL; null when it has none. */
  appDatabase(app: string): Promise<AsyncIterable<Uint8Array> | null>
}

export type CompanyExportInput = {
  file: string
  rules: Record<string, TableRule>
  excludedSchemas: Record<string, string>
  /** null until the company is named (Settings → Company or the founding interview). */
  company: { name: string | null }
  appVersion: string
  requestedBy: string
  now: () => Date
  /** The install's embedding model and dimensions: the exported vectors were made with it. */
  embedding: EmbeddingIdentity
}

export type TableReport = {
  table: string
  rows: number
  /** Private rows left out (not in data/ at all). */
  privateRows: number
  secretColumns: string[]
  /** Company-sealed texts written as plaintext / envelopes left sealed (a member's own key on a non-private row). */
  unsealed?: number
  stillSealed?: number
}

export type AppReport = { app: string; database: string | null; reason?: string }

export type CompanyExportManifest = {
  format: number
  appVersion: string
  company: string | null
  exportedAt: string
  requestedBy: string
  tables: TableReport[]
  excluded: { table: string; reason: string }[]
  /** Which embedding model made the exported vectors, per table (an import reuses them only on a match). */
  vectors: VectorManifest
  /** What mail/, calendar/ and contacts/ hold. */
  formats: StandardReport
  apps: AppReport[]
  entries: ArchiveEntry[]
}

/** `bytes`: the archive's size on disk. */
export type CompanyExportResult = { manifest: CompanyExportManifest; bytes: number }

async function* jsonLines(plan: Extract<TablePlan, { export: 'rows' }>, ports: CompanyExportPorts, report: TableReport) {
  const enc = new TextEncoder()
  const count: UnsealCount = { unsealed: 0, stillSealed: 0 }
  const sealed = SEALED_COLUMNS[plan.table] !== undefined
  for await (const batch of ports.rows(plan.sql)) {
    let chunk = ''
    for (const r of batch) {
      // The planned SELECT gives a private row as NULL: counted, never written.
      if (r.row === null) {
        report.privateRows += 1
        continue
      }
      const row = sealed ? await unsealRow(plan.table, r.row as Record<string, unknown>, ports.openEnvelope, count) : (r.row as Record<string, unknown>)
      report.rows += 1
      chunk += JSON.stringify(row) + '\n'
    }
    if (chunk) yield enc.encode(chunk)
  }
  if (count.unsealed || count.stillSealed) Object.assign(report, count)
}

export async function buildCompanyExport(input: CompanyExportInput, ports: CompanyExportPorts): Promise<CompanyExportResult> {
  // The plan is checked before a single byte is written: an unclassified table stops here.
  const plan = planCompanyExport(await ports.catalog(), input.rules, input.excludedSchemas, adoptedTableNames(), await ports.privateColumns())
  const vectors = vectorManifest(plan, await ports.vectorColumns(), input.embedding)
  const archive = new StreamingArchive(input.file)
  try {
    const tables: TableReport[] = []
    const excluded: { table: string; reason: string }[] = []
    for (const p of plan) {
      if (p.export === 'excluded') {
        excluded.push({ table: p.table, reason: p.reason })
        continue
      }
      const report: TableReport = { table: p.table, rows: 0, privateRows: 0, secretColumns: p.secret }
      await archive.add(`data/${p.table}.jsonl`, jsonLines(p, ports, report))
      tables.push(report)
    }
    for await (const f of ports.files()) await archive.add(`files/${f.path}`, f.open(), { store: true })
    const formats = emptyStandardReport()
    for await (const e of ports.standard(formats)) await archive.add(e.path, e.open(), { store: e.store })
    const apps: AppReport[] = []
    for (const app of await ports.apps()) {
      const dump = await ports.appDatabase(app)
      if (!dump) {
        apps.push({ app, database: null, reason: 'the app declares no database' })
        continue
      }
      const path = `apps/${safeSegment(app)}/database.sql`
      await archive.add(path, dump)
      apps.push({ app, database: path })
    }

    const manifestBase = {
      format: COMPANY_EXPORT_FORMAT,
      appVersion: input.appVersion,
      company: input.company.name,
      exportedAt: input.now().toISOString(),
      requestedBy: input.requestedBy,
      tables,
      excluded,
      vectors,
      formats,
      apps,
    }
    await archive.addText('README.md', readme(manifestBase))
    await archive.addText('RECONNECT.md', reconnect(tables))
    const manifest: CompanyExportManifest = { ...manifestBase, entries: [...archive.list()] }
    // Written last: it lists every other entry with its sha256.
    await archive.addText('manifest.json', JSON.stringify(manifest, null, 2) + '\n')
    await archive.finish()
    return { manifest, bytes: (await stat(input.file)).size }
  } catch (err) {
    await archive.abort()
    throw err
  }
}

function readme(m: Omit<CompanyExportManifest, 'entries'>): string {
  const privateRows = m.tables.reduce((n, t) => n + t.privateRows, 0)
  const stillSealed = m.tables.reduce((n, t) => n + (t.stillSealed ?? 0), 0)
  return `# ${m.company ?? 'Company'} export

Exported ${m.exportedAt} from eigenEnterprise ${m.appVersion} (export format ${m.format}).

This archive is everything the company owns, in open formats. You need no
eigenEnterprise to read it.

- \`data/<table>.jsonl\`: every table of the company database, one JSON object per line.
  Columns keep their database names. Times are ISO 8601. Binary values are hex (\`\\\\x…\`).
- \`files/\`: the company's files with their original bytes.
- \`mail/<mailbox>/<folder>/<received>_<id>.eml\`: every message of every shared mailbox
  (${m.formats.mailboxes.reduce((n, b) => n + b.messages, 0)} messages in ${m.formats.mailboxes.length} mailboxes), RFC 5322. Received mail is
  the original as it arrived, attachments included; mail sent from here is rebuilt from its
  headers and text (its attachments were never kept).
- \`mail/<mailbox>/attachments/<attachment id>/<file name>\`: each received attachment's
  original bytes (${m.formats.mailboxes.reduce((n, b) => n + b.attachments, 0)} files). \`mail/index.jsonl\` links every message and attachment row
  of \`data/inbox_messages.jsonl\` / \`data/inbox_attachments.jsonl\` (by \`id\`) to its files.
- \`calendar/<member>.ics\`: each member's calendar, iCalendar (RFC 5545), ${m.formats.events} events.
- \`contacts/contacts.vcf\`: every contact as a vCard 4.0 (RFC 6350), ${m.formats.contacts} contacts.
- \`apps/<app>/database.sql\`: each website app's own database as a plain SQL dump
  (\`psql -f database.sql\` into an empty database; no owners or grants).
- Texts every member may read (shared project tasks, AI co-workers' thoughts, notes marked for
  the company, shared task closures, the company brain's content) are stored encrypted; here they
  are plaintext in their columns (\`raw_text\`, \`normalized_text\`, \`metadata\`, \`body_text\`,
  \`title\`, \`text\`), the encrypted copy dropped. \`_unsealed\` on such a row names the opened
  columns (an import into eigenEnterprise seals them again with its own key).
- \`manifest.json\`: every file in this archive with its size and sha256, the row
  count per table, the tables left out with the reason, what the open formats hold
  (\`formats\`) and each app's database (\`apps\`).
- Vector columns (\`embedding\`) are the brain's search index. \`manifest.json\` → \`vectors\` names the
  embedding model (${m.vectors.model ?? 'none pinned yet'}, ${m.vectors.dimensions} dimensions) that made them, so an import into an
  install with the same model reuses them instead of embedding everything again.
- \`RECONNECT.md\`: the keys and connections to set up again. Secrets are never exported.

## Private data

Everything in eigenEnterprise is the company's, except what a member clearly
marked private: private Memory, DMs, personal mailboxes, busy or private calendar
events, a member's own assistant chats and the like. Those rows are not in this
export at all (${privateRows} rows left out, \`privateRows\` per table in manifest.json),
and neither are the rows that only exist through them. The same holds in every
format: personal mailboxes have no \`.eml\` and no attachments
(${m.formats.personalMailboxesLeftOut} left out), and busy or private calendar events are in no \`.ics\`
(${m.formats.privateEvents} events left out).
${m.formats.blockedAttachments ? `\n${m.formats.blockedAttachments} attachments Amazon flagged as a virus are not taken out of their mail (the .eml is the original).\n` : ''}
## Left out on purpose

${m.excluded.length ? m.excluded.map((e) => `- \`${e.table}\`: ${e.reason}`).join('\n') : '- nothing'}
${m.apps.filter((a) => !a.database).map((a) => `- app \`${a.app}\`: ${a.reason}`).join('\n')}
- Attachments of mail sent from here: the server never kept them (the .eml has the text).
${stillSealed ? `- ${stillSealed} encrypted texts on rows every member may read are sealed with their member's own key (a re-key that never ran); they stay encrypted (\`stillSealed\` per table in manifest.json).\n` : ''}`
}

function reconnect(tables: TableReport[]): string {
  const withSecrets = tables.filter((t) => t.secretColumns.length > 0)
  return `# Set these up again

Secrets (API keys, tokens, passwords, private keys) never leave the system in
plain text, and neither do the private texts a module keeps for one person.
These tables held one; the rows are exported, these columns are not:

${withSecrets.length ? withSecrets.map((t) => `- \`${t.table}\` (${t.rows} rows): ${t.secretColumns.map((c) => `\`${c}\``).join(', ')}`).join('\n') : '- none'}
`
}
