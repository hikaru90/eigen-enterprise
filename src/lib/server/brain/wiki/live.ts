import type { WikiCompileDeps, WikiJev, WikiWriteRequest, WikiWriteResult } from './compile'
import type { WikiLintDeps, WikiLintJev } from './lint'
import type { LintSchedule } from './night'
import type { WikiFileDeps } from './file-answer'
import type { WikiOrgPerson } from './people'
import { and, eq } from 'drizzle-orm'
import type { OrgChartEntry } from '$lib/ports/coworkers'
import type { AppDatabase } from '$lib/server/db/context'
import type { DecisionResult } from '$lib/server/decisions/decide'
import { brainWikiContradicts, brainWikiDeservesPage, brainWikiFileWorthy, brainWikiGap, type WikiGap, brainWikiNewPage, brainWikiSourcePage, brainWikiTouches } from './decision-kinds'
import { hintEntityResolver } from './resolver'

/**
 * The compiler's live dependencies: Jev through src/lib/server/decisions, the write through the
 * gateway (task `brain.wiki_compile`, cost on the row and on the revision), the org chart from the
 * co-workers service. All of it runs on the company's provider as the company owner: the wiki is
 * the company's, not any one member's.
 */

async function asCompanyOwner<T>(fn: (owner: string) => Promise<T>): Promise<T> {
  const [{ companyOwnerId, onCompanyProvider }, { withDbUser }] = await Promise.all([import('$lib/server/llm/company-provider'), import('$lib/server/db')])
  const owner = await companyOwnerId()
  if (!owner) throw new Error('The company wiki needs the company owner’s AI provider; the company has no owner yet.')
  return withDbUser(owner, () => onCompanyProvider(() => fn(owner)))
}

/**
 * Shadow kinds with no current judge return `observed`; the compiler acts on Jev's observed choice
 * (see decision-kinds.ts: nothing is served from the wiki until W4/W6). No answer fails the item.
 */
function choiceOf<C extends string>(r: DecisionResult<C>, kind: string): C {
  if (r.outcome === 'decided') return r.choice
  if (r.outcome === 'observed' && r.jev) return r.jev.choice
  throw new Error(`${kind}: Jev gave no answer.`)
}

export const liveWikiJev: WikiJev = {
  async touches(item, pages) {
    const { decideMany } = await import('$lib/server/decisions/decide')
    return asCompanyOwner(async (owner) => {
      const rs = await decideMany(brainWikiTouches, pages.map((page) => ({ input: { item, page } })), { requestedBy: owner, judge: { none: true } })
      return rs.map((r) => choiceOf(r, brainWikiTouches.id) === 'yes')
    })
  },
  async newPage(item, nearby) {
    const { decide } = await import('$lib/server/decisions/decide')
    return asCompanyOwner(async (owner) => choiceOf(await decide(brainWikiNewPage, { item, nearby }, { requestedBy: owner, judge: { none: true } }), brainWikiNewPage.id))
  },
  async sourcePage(item) {
    const { decide } = await import('$lib/server/decisions/decide')
    return asCompanyOwner(async (owner) => choiceOf(await decide(brainWikiSourcePage, item, { requestedBy: owner, judge: { none: true } }), brainWikiSourcePage.id) === 'yes')
  },
  async contradicts(item, claims) {
    const { decideMany } = await import('$lib/server/decisions/decide')
    return asCompanyOwner(async (owner) => {
      const rs = await decideMany(brainWikiContradicts, claims.map((c) => ({ input: { item, ...c } })), { requestedBy: owner, judge: { none: true } })
      return rs.map((r) => choiceOf(r, brainWikiContradicts.id))
    })
  },
}

export const WIKI_WRITE_SYSTEM = `You write one page of a company wiki that only an AI assistant reads, to know the company.
You WRITE; every decision was already taken and is given to you. Follow the conventions page exactly.

Return ONE JSON object:
{"title"?: string, "index_line": string, "sections": [{"anchor": string, "heading": string, "text": string, "cites": [string]}], "remove"?: [string]}

- "title": only when the page is new (page.slug is null): the page's subject as a short name.
- "index_line": one sentence saying what the page covers now.
- "sections": ONLY the sections you add or rewrite; sections you do not list stay as they are. Reuse an
  existing anchor to rewrite that section. Anchors are lower-case words joined by dashes.
- "text": Markdown without headings of level 1 or 2 and without a Sources line (code adds it). Link other
  pages only as [[slug]] and only slugs from "slugs".
- "cites": the ids (from "cites") of the sources the section's text rests on. At least one.
- "remove": anchors of sections that no longer hold (e.g. replaced by a rewrite under another anchor).
- mode "ingest": fold the new source into the page. For each entry of "contradictions", rewrite that
  section: "supersedes" → state the new fact and keep the old one marked *superseded*; "disputes" → keep
  both versions, marked *disputed*.
- mode "lint": write exactly the sections in "rewrite" (for a new page, page.slug is null: the whole page)
  from "sources" only. For each entry of "contradictions", rewrite that section as in mode "ingest". Drop
  any [[link]] whose slug is not in "slugs" (write the plain words instead). Touch no other section.
- mode "forget": rewrite exactly the sections in "rewrite" from "sources" only (a source was withdrawn);
  write nothing that only the withdrawn source said; touch no other section.
- mode "file": an answer the assistant gave ("answer") is kept as a topic page. Give it a "title" naming the
  topic (not the question), and write it from "sources" only: state what the sources support, drop what
  they don't.
- People appear only as owners or role holders. Never write what a person did, how much, or how well.`

function chatContent(response: unknown): string {
  const choices = (response as { choices?: unknown })?.choices
  const content = Array.isArray(choices) ? (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content : undefined
  if (typeof content !== 'string' || !content.trim()) throw new Error('brain.wiki_compile: the model returned no content.')
  return content
}

export async function liveWikiWrite(req: WikiWriteRequest): Promise<WikiWriteResult> {
  const [{ llmChatCompletion }, { extractGatewayReportedCostUsd }, { stripMarkdownJsonFences }] = await Promise.all([
    import('$lib/server/llm/llm-client'),
    import('$lib/server/llm/gateway-cost'),
    import('$lib/server/memory/llm-json-content'),
  ])
  const { schema, ...rest } = req
  const response = await asCompanyOwner((owner) =>
    llmChatCompletion({
      userId: owner,
      task: req.mode === 'file' ? 'brain.wiki_file' : 'brain.wiki_compile',
      temperature: 0,
      responseFormat: 'json_object',
      // Items include company Memory documents: their text is never logged or analysed.
      contentOrigin: 'memory',
      messages: [
        { role: 'system', content: `${WIKI_WRITE_SYSTEM}\n\n--- Conventions page ---\n${schema}` },
        { role: 'user', content: JSON.stringify(rest) },
      ],
    }),
  )
  const text = stripMarkdownJsonFences(chatContent(response))
  let output: unknown
  try {
    output = JSON.parse(text)
  } catch {
    throw new Error('brain.wiki_compile: the model did not return JSON.')
  }
  return { output, costUsd: extractGatewayReportedCostUsd(response) }
}

/**
 * Everyone's seat from the org chart (title, accountabilities, reports-to) with their profile name,
 * read through the kernel registry (`org.chart`, the co-workers module's read tool) as the company
 * owner — the core never imports the module. The module inactive or absent: the tool is refused
 * and the people pass fails loud (logged; the item compile still runs).
 */
export async function liveOrgPeople(): Promise<WikiOrgPerson[]> {
  const [{ companyOwnerId }, { personRun }] = await Promise.all([import('$lib/server/llm/company-provider'), import('$lib/server/org/person-run')])
  const owner = await companyOwnerId()
  if (!owner) throw new Error('The company has no owner yet, so the org chart cannot be read for the wiki.')
  const { people } = await personRun<{ people: OrgChartEntry[] }>({ id: owner }, 'org.chart', {})
  return people.map((p) => ({
    userId: p.id,
    name: p.name,
    kind: p.kind === 'coworker' ? 'coworker' : 'human',
    title: p.title,
    accountabilities: p.accountabilities,
    reportsToUserIds: p.reportsToUserIds,
  }))
}

/** brain.wiki_file_worthy as the company owner (shadow, acted on: see choiceOf). */
export async function liveFileWorthy(input: Parameters<WikiFileDeps['worthy']>[0]): Promise<boolean> {
  const { decide } = await import('$lib/server/decisions/decide')
  return asCompanyOwner(async (owner) => choiceOf(await decide(brainWikiFileWorthy, input, { requestedBy: owner, judge: { none: true } }), brainWikiFileWorthy.id) === 'yes')
}

export async function liveFileDeps(): Promise<WikiFileDeps> {
  const { brainIntakeDb } = await import('$lib/server/brain/intake/port')
  return { db: await brainIntakeDb(), worthy: liveFileWorthy, write: liveWikiWrite }
}

/** Page embeddings through the gateway (task `brain.wiki_embedding`), paid by the company owner. */
export async function liveEmbedPages(texts: string[]): Promise<number[][]> {
  const { createThoughtEmbeddings } = await import('$lib/server/llm/embedding')
  return asCompanyOwner((owner) => createThoughtEmbeddings(owner, texts, 'brain.wiki_embedding'))
}

/** The searcher's query embedding, paid by the searcher (the member the brain acts for). */
export async function liveEmbedQuery(userId: string, query: string): Promise<number[]> {
  const { createThoughtEmbedding } = await import('$lib/server/llm/embedding')
  return createThoughtEmbedding(userId, query, 'brain.wiki_embedding')
}

export async function liveCompileDeps(): Promise<WikiCompileDeps> {
  const { brainIntakeDb } = await import('$lib/server/brain/intake/port')
  return { db: await brainIntakeDb(), resolver: hintEntityResolver, jev: liveWikiJev, write: liveWikiWrite }
}


// ─── the nightly lint (W5) ───────────────────────────────────────────────────

export const liveLintJev: WikiLintJev = {
  async deservesPage(inputs) {
    const { decide } = await import('$lib/server/decisions/decide')
    return asCompanyOwner(async (owner) => {
      const out: boolean[] = []
      for (const input of inputs) out.push(choiceOf(await decide(brainWikiDeservesPage, input, { requestedBy: owner, judge: { none: true } }), brainWikiDeservesPage.id) === 'yes')
      return out
    })
  },
  contradicts: (item, claims) => liveWikiJev.contradicts(item, claims),
  async gap(inputs) {
    const { decide } = await import('$lib/server/decisions/decide')
    return asCompanyOwner(async (owner) => {
      const out: WikiGap[] = []
      for (const input of inputs) out.push(choiceOf(await decide(brainWikiGap, input, { requestedBy: owner, judge: { none: true } }), brainWikiGap.id))
      return out
    })
  },
}

/**
 * A gap's question goes through the questions module's registry tool (`questions.ask`) as the
 * company owner — a normal question to one person; the wiki is never shown. The module inactive:
 * the tool is refused and the lint fails loud (logged by the tick).
 */
async function askAsOwner(owner: string, q: { toUserId: string; text: string; tags: string[] }): Promise<void> {
  const { personRun } = await import('$lib/server/org/person-run')
  await personRun({ id: owner }, 'questions.ask', { text: q.text, tags: q.tags, person_ids: [q.toUserId] })
}

/** The owner's overnight schedule (the row overnight consolidation uses; its defaults otherwise). */
export async function liveLintSchedule(db: AppDatabase, owner: string): Promise<LintSchedule> {
  const [{ userScheduledTask }, c] = await Promise.all([import('$lib/server/db/schema'), import('$lib/server/job-queue/constants')])
  const [row] = await db
    .select({ timezone: userScheduledTask.timezone, runHour: userScheduledTask.runHour, runMinute: userScheduledTask.runMinute })
    .from(userScheduledTask)
    .where(and(eq(userScheduledTask.userId, owner), eq(userScheduledTask.taskType, c.OVERNIGHT_CONSOLIDATION_JOB)))
    .limit(1)
  return row ?? { timezone: c.DEFAULT_OVERNIGHT_TIMEZONE, runHour: c.DEFAULT_OVERNIGHT_HOUR, runMinute: c.DEFAULT_OVERNIGHT_MINUTE }
}

export async function liveLintDeps(db: AppDatabase, owner: string, night: string): Promise<WikiLintDeps> {
  return { db, jev: liveLintJev, write: liveWikiWrite, ask: (q) => askAsOwner(owner, q), askerId: owner, night }
}
