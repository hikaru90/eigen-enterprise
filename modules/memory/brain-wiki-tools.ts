import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolDescriptor } from '$lib/kernel/types'
import type { WikiIndex, WikiLogLine, WikiPageView, WikiRevisionView } from '$lib/server/brain/wiki/types'
import { BRAIN_WIKI_TOOL_NAMES } from './manifest'

/**
 * The company wiki's registry tools (plan/phase-brain-wiki.md W3, §4.5). Memory owns the `brain`
 * namespace. There is no wiki page in the app (owner §1.2): these tools are how the assistant, the
 * `ee` CLI and admins reach it.
 *
 * - members: `brain.wiki_index` (every page's line, grouped by kind), `brain.wiki_read` (pages by
 *   slug), `brain.wiki_log` (`[date] op | subject`), `brain.wiki_history` (a page's revisions);
 * - admins: `brain.wiki_rebuild` (remove compiled pages, recompile every source),
 *   `brain.wiki_schema_get` / `brain.wiki_schema_set` (the conventions page, versioned).
 */

export { BRAIN_WIKI_TOOL_NAMES }

export type BrainWikiToolDeps = {
  index?: () => Promise<WikiIndex>
  read?: (slugs: readonly string[]) => Promise<WikiPageView[]>
  log?: (limit: number) => Promise<WikiLogLine[]>
  history?: (slug: string) => Promise<WikiRevisionView[] | null>
  rebuild?: (requestedBy: string) => Promise<{ removedPages: number; requeuedItems: number }>
  schemaGet?: () => Promise<{ version: number; body: string; setBy: string | null }>
  schemaSet?: (body: string, setBy: string) => Promise<number>
}

const read = () => import('$lib/server/brain/wiki/read')
const wikiStore = () => import('$lib/server/brain/wiki/store')
const adminDb = async () => (await import('$lib/server/brain/intake/port')).brainIntakeDb()
const memberDb = async () => (await import('$lib/server/db')).companyDb()

const live: Required<BrainWikiToolDeps> = {
  index: async () => (await read()).wikiIndex(await memberDb()),
  read: async (slugs) => (await read()).wikiRead(await memberDb(), slugs),
  log: async (limit) => (await read()).wikiLog(await memberDb(), limit),
  history: async (slug) => (await read()).wikiHistory(await memberDb(), slug),
  rebuild: async (by) => (await wikiStore()).rebuildWiki(await adminDb(), by, randomUUID()),
  // The admin pool: reading also seeds the default the first time.
  schemaGet: async () => (await wikiStore()).ensureSchema(await adminDb()),
  schemaSet: async (body, by) => (await wikiStore()).setSchema(await adminDb(), body, by),
}

const MEMBER = ['admin', 'member', 'agent']
const noInput = z.object({}).strict()
const readInput = z.object({ slugs: z.array(z.string().min(1).max(200)).min(1).max(20) }).strict()
const logInput = z.object({ limit: z.number().int().min(1).max(200).default(50) }).strict()
const historyInput = z.object({ slug: z.string().min(1).max(200) }).strict()
const schemaSetInput = z.object({ body: z.string().trim().min(1).max(50_000) }).strict()

export function createBrainWikiTools(overrides: BrainWikiToolDeps = {}): ToolDescriptor[] {
  const d = { ...live, ...overrides }
  return [
    {
      name: 'brain.wiki_index',
      module: 'memory',
      summary:
        'The company wiki’s index: one line per page (projects, outcomes, stakeholders, topics, products, roles, people, sources, glossary, the company overview), grouped by kind, with last update and source count. The brain’s overview of the whole company; read pages with brain.wiki_read.',
      permission: { roles: MEMBER },
      auditClass: 'read',
      inputSchema: noInput,
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return d.index()
      },
    },
    {
      name: 'brain.wiki_read',
      module: 'memory',
      summary:
        'Read company wiki pages by slug (from brain.wiki_index, e.g. "company", "project/website-relaunch"): Markdown with sections, [[links]] and each section’s sources ([^source id]). Unknown slugs are left out.',
      permission: { roles: MEMBER },
      auditClass: 'read',
      inputSchema: readInput,
      handler: async (_ctx, input) => ({ pages: await d.read(readInput.parse(input).slugs) }),
    },
    {
      name: 'brain.wiki_log',
      module: 'memory',
      summary: 'The company wiki’s log, newest first: one line per change ("[date] ingest | source", forget, profile, rebuild, schema).',
      permission: { roles: MEMBER },
      auditClass: 'read',
      inputSchema: logInput,
      handler: async (_ctx, input) => ({ lines: await d.log(logInput.parse(input ?? {}).limit) }),
    },
    {
      name: 'brain.wiki_history',
      module: 'memory',
      summary: 'Every revision of one company wiki page, newest first: version, cause (ingest, profile, rebuild …), the source that caused it, cost and the body then.',
      permission: { roles: MEMBER },
      auditClass: 'read',
      inputSchema: historyInput,
      handler: async (_ctx, input) => {
        const { slug } = historyInput.parse(input)
        const revisions = await d.history(slug)
        if (!revisions) throw new KernelError('invalid_input', `No wiki page "${slug}".`)
        return { slug, revisions }
      },
    },
    {
      name: 'brain.wiki_rebuild',
      module: 'memory',
      summary:
        'Rebuild the company wiki from its sources: removes every compiled page (person and role pages stay; code rebuilds them) and queues every source again, so the brain recompiles the wiki over the next background passes. Revisions and the log are kept. Costs model calls for every source.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: noInput,
      activity: () => 'Started rebuilding the company wiki',
      handler: async (ctx, input) => {
        noInput.parse(input ?? {})
        return d.rebuild(ctx.principal.id)
      },
    },
    {
      name: 'brain.wiki_schema_get',
      module: 'memory',
      summary: 'The company wiki’s conventions page (page kinds, section templates, link and citation rules) the brain follows when it writes, with its version.',
      permission: { roles: ['admin'] },
      auditClass: 'read',
      inputSchema: noInput,
      handler: async (_ctx, input) => {
        noInput.parse(input ?? {})
        return d.schemaGet()
      },
    },
    {
      name: 'brain.wiki_schema_set',
      module: 'memory',
      summary:
        'Replace the company wiki’s conventions page (Markdown) with a new version; the brain follows it from the next write on. Page kinds are fixed in code: the page describes them but cannot add one.',
      permission: { roles: ['admin'] },
      auditClass: 'mutate',
      inputSchema: schemaSetInput,
      activity: () => 'Changed the company wiki’s conventions',
      handler: async (ctx, input) => ({ version: await d.schemaSet(schemaSetInput.parse(input).body, ctx.principal.id) }),
    },
  ]
}
