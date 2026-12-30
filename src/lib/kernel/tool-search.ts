import type { ToolDescriptor } from './types'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { EMBEDDING_MAX_INPUTS_PER_CALL } from '../ai/embedding-batch'
import { strictToolSchema, toolInputJsonSchema } from './openapi'
import { selectToolSurface } from './tool-surface'

/**
 * Tool search (brain cost cut, 2026-12-15): "which tool does X?" in ONE step instead of
 * namespaces → list → list → help. The query is ranked against every tool within the
 * caller's reach (active modules ∩ the caller's roles, optionally narrowed to some modules —
 * the brain's ee tool narrows to its agent's tool scope) by embedding similarity of the query
 * to each tool's name + description (vectors → the embedding model, through the gateway; no
 * keyword matching decides anything). The answer is the best tools with one short line each,
 * plus the top hit's full input schema, so the next step can run it without `tool help`.
 *
 * Tool vectors live in process memory, keyed by a hash of (embedding model, text): computed
 * lazily in batches the first time a tool is ranked, recomputed only when its text or the
 * install's embedding model changes. The query gets one vector per call. Any embedding failure
 * fails the search loud; there is no fallback ranking.
 */

export const TOOL_SEARCH_TOOL_NAME = 'kernel.tool_search'
export const KERNEL_TOOL_SEARCH_TOOL_NAMES = [TOOL_SEARCH_TOOL_NAME] as const

export const TOOL_SEARCH_DEFAULT_LIMIT = 5
export const TOOL_SEARCH_MAX_LIMIT = 10
/** A search hit's line: the description's first sentence, at most this many characters. */
export const TOOL_SEARCH_SUMMARY_CHARS = 140
/** A compact `tool list` line (the brain's listings): at most this many characters. */
export const TOOL_LIST_SUMMARY_CHARS = 100

/**
 * The description's first sentence, cut to `maxChars` (an ellipsis marks a cut). Structural
 * only: a sentence ends at `.`, `!` or `?` followed by whitespace and an upper-case letter,
 * a digit or an opening quote/bracket, or at a line break, or at the end of the text — so
 * "e.g. drive" or "v1.2" do not end one. Nothing here reads meaning.
 */
export function firstSentence(text: string, maxChars: number): string {
  if (!Number.isInteger(maxChars) || maxChars < 2) throw new Error(`firstSentence: maxChars must be an integer ≥ 2 (got ${maxChars})`)
  const flat = text.trim()
  const lineEnd = flat.search(/\r?\n/)
  const firstLine = lineEnd === -1 ? flat : flat.slice(0, lineEnd).trim()
  const end = firstLine.search(/[.!?](?=\s+[\p{Lu}\p{N}"“‘'([]|\s*$)/u)
  const sentence = (end === -1 ? firstLine : firstLine.slice(0, end + 1)).replace(/\s+/g, ' ')
  if (sentence.length <= maxChars) return sentence
  const room = sentence.slice(0, maxChars - 1)
  const lastSpace = room.lastIndexOf(' ')
  // Cut at a word boundary when one is near the limit; else hard at the limit.
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? room.slice(0, lastSpace) : room
  return `${cut.replace(/[\s,;:–—-]+$/u, '')}…`
}

/** The gateway's embedding model, as the tool search uses it (injected; tests fake it). */
export type ToolSearchEmbedder = {
  /** The embedding model the gateway resolves for `payerId` right now: part of each vector's cache key. */
  model(payerId: string): Promise<string>
  /** One gateway call: one vector per text, in order, paid by `payerId`. Throws on any failure. */
  embed(payerId: string, texts: string[]): Promise<number[][]>
}

/** Where the tool vectors outlive the process (injected; live: src/lib/server/tool-vectors/store.ts). */
export type ToolVectorStore = {
  /** The stored vectors of `keys`; a key without one is left out. */
  load(keys: string[]): Promise<Map<string, Float32Array>>
  save(vectors: ReadonlyMap<string, Float32Array>): Promise<void>
}

export type ToolVectorIndex = {
  /** `tools` (or anything with a name and a summary) ranked by similarity to `query`, best first, at most `limit`. Throws when embedding fails. */
  rank<T extends Pick<ToolDescriptor, 'name' | 'summary'>>(tools: readonly T[], query: string, limit: number, payerId: string): Promise<T[]>
}

/** What a tool's vector is made of: its name and its whole description. */
export function toolSearchText(tool: Pick<ToolDescriptor, 'name' | 'summary'>): string {
  return `${tool.name}: ${tool.summary}`
}

function vectorKey(model: string, text: string): string {
  return createHash('sha256').update(model).update('\0').update(text).digest('hex')
}

function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error(`tool search: vector dimensions differ (${a.length} vs ${b.length})`)
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!
    na += a[i]! * a[i]!
    nb += b[i]! * b[i]!
  }
  if (na === 0 || nb === 0) throw new Error('tool search: the embedding model returned a zero vector')
  return dot / Math.sqrt(na * nb)
}

/**
 * The process-wide tool vector cache + ranking. Concurrent searches share one computation per
 * tool text (in-flight batches are reused); a failed batch is forgotten, so the next search
 * tries again — and fails loud again if the gateway still cannot embed. With a `store`, texts
 * this process has not seen are read from it first and only the ones it lacks are embedded (and
 * kept there), so a restart costs a read and an update only its changed tools.
 */
export function createToolVectorIndex(
  embedder: ToolSearchEmbedder,
  options: { batchSize?: number; maxEntries?: number; store?: ToolVectorStore } = {},
): ToolVectorIndex {
  // The gateway's embedding model refuses more than EMBEDDING_MAX_INPUTS_PER_CALL texts per call
  // (HTTP 400 "given batch size overflow maximal one" at 128; the wiki's 32 is the proven size).
  const batchSize = options.batchSize ?? EMBEDDING_MAX_INPUTS_PER_CALL
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > EMBEDDING_MAX_INPUTS_PER_CALL) {
    throw new Error(`tool search: batchSize must be an integer from 1 to ${EMBEDDING_MAX_INPUTS_PER_CALL} (got ${batchSize})`)
  }
  const maxEntries = options.maxEntries ?? 4096
  const vectors = new Map<string, Float32Array>()
  const inflight = new Map<string, Promise<Float32Array>>()

  const remember = (key: string, vector: Float32Array) => {
    vectors.set(key, vector)
    while (vectors.size > maxEntries) {
      const oldest = vectors.keys().next().value
      if (oldest === undefined) break
      vectors.delete(oldest)
    }
  }

  type Missing = { key: string; text: string }

  /** One gateway call: the batch's vectors by key, kept in the store. */
  const embedBatch = async (payerId: string, batch: Missing[]): Promise<Map<string, Float32Array>> => {
    const out = await embedder.embed(payerId, batch.map((b) => b.text))
    if (out.length !== batch.length) {
      throw new Error(`tool search: the embedding model returned ${out.length} vectors for ${batch.length} tools`)
    }
    const made = new Map(batch.map((b, j) => [b.key, Float32Array.from(out[j]!)]))
    // Not awaited: the answer is in hand. A vector that could not be kept is made again after a restart.
    options.store?.save(made).catch((err: unknown) => console.error('[tool search] could not keep the tool vectors', err))
    return made
  }

  /** Which vectors answer each key: the stored ones, and one gateway call per batch of the rest. */
  const resolveMissing = async (payerId: string, missing: Missing[]) => {
    const stored = options.store ? await options.store.load(missing.map((m) => m.key)) : new Map<string, Float32Array>()
    const sources = new Map<string, Promise<Map<string, Float32Array>>>()
    const known = Promise.resolve(stored)
    for (const key of stored.keys()) sources.set(key, known)
    const rest = missing.filter((m) => !stored.has(m.key))
    for (let i = 0; i < rest.length; i += batchSize) {
      const batch = rest.slice(i, i + batchSize)
      const made = embedBatch(payerId, batch)
      for (const b of batch) sources.set(b.key, made)
    }
    return sources
  }

  const schedule = (payerId: string, missing: Missing[]) => {
    const sources = resolveMissing(payerId, missing)
    for (const { key } of missing) {
      inflight.set(
        key,
        sources
          .then((of) => of.get(key)!)
          .then(
            (vectorsByKey) => {
              const vector = vectorsByKey.get(key)!
              inflight.delete(key)
              remember(key, vector)
              return vector
            },
            (err: unknown) => {
              inflight.delete(key)
              throw err
            },
          ),
      )
    }
  }

  return {
    async rank(tools, query, limit, payerId) {
      if (tools.length === 0) return []
      const model = await embedder.model(payerId)
      const keys = tools.map((tool) => vectorKey(model, toolSearchText(tool)))
      const missing: Missing[] = []
      const queued = new Set<string>()
      tools.forEach((tool, i) => {
        const key = keys[i]!
        if (vectors.has(key) || inflight.has(key) || queued.has(key)) return
        queued.add(key)
        missing.push({ key, text: toolSearchText(tool) })
      })
      if (missing.length > 0) schedule(payerId, missing)
      // Taken now, synchronously: a vector evicted later in this call is still in hand.
      const toolVectors = Promise.all(keys.map((key) => vectors.get(key) ?? inflight.get(key)!))
      const queryVector = embedder.embed(payerId, [query]).then((out) => {
        if (out.length !== 1) throw new Error(`tool search: the embedding model returned ${out.length} vectors for one query`)
        return Float32Array.from(out[0]!)
      })
      const [q, vs] = await Promise.all([queryVector, toolVectors])
      return tools
        .map((tool, at) => ({ tool, at, score: cosine(q, vs[at]!) }))
        .sort((a, b) => b.score - a.score || a.at - b.at)
        .slice(0, limit)
        .map((r) => r.tool)
    },
  }
}

const searchInput = z
  .object({
    /** What the caller wants to do, in their own words. */
    query: z.string().trim().min(1).max(500),
    limit: z.number().int().min(1).max(TOOL_SEARCH_MAX_LIMIT).optional(),
    /** Only tools of these modules (narrows the reach, never widens it). */
    modules: z.array(z.string().min(1)).max(500).optional(),
  })
  .strict()

const searchOutput = z.object({
  results: z.array(z.object({ name: z.string(), summary: z.string() })),
  /** The input JSON schema of results[0] (null when nothing is in reach). */
  topSchema: z.record(z.string(), z.unknown()).nullable(),
})
export type ToolSearchResult = z.infer<typeof searchOutput>

export type ToolSearchDeps = {
  /** Every registered tool (the registry's list). */
  tools: () => readonly ToolDescriptor[]
  /** Module activation of a tool (ModuleRegistry.isToolActive); unknown ⇒ false. */
  isToolActive: (toolName: string) => Promise<boolean>
  index: ToolVectorIndex
}

export function createToolSearchTools(deps: ToolSearchDeps): ToolDescriptor[] {
  return [
    {
      name: TOOL_SEARCH_TOOL_NAME,
      module: 'kernel',
      summary:
        'Find the tools for a task: describe what you want to do in a few words; returns the best-fitting tools you may run (name + one line each, best first) and the input schema of the best one. Ranked by meaning, not by keywords.',
      auditClass: 'read',
      inputSchema: searchInput,
      outputSchema: searchOutput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = searchInput.parse(input)
        const reach = await selectToolSurface(
          deps.tools().filter((tool) => tool.name !== TOOL_SEARCH_TOOL_NAME),
          {
            isToolActive: deps.isToolActive,
            roles: ctx.principal.roles,
            toolScope: i.modules === undefined ? 'all' : { modules: i.modules },
          },
        )
        const ranked = await deps.index.rank(reach, i.query, i.limit ?? TOOL_SEARCH_DEFAULT_LIMIT, ctx.principal.id)
        const top = ranked[0]
        return {
          results: ranked.map((tool) => ({ name: tool.name, summary: firstSentence(tool.summary, TOOL_SEARCH_SUMMARY_CHARS) })),
          topSchema: top === undefined ? null : strictToolSchema(toolInputJsonSchema(top.inputSchema)),
        } satisfies ToolSearchResult
      },
    },
  ]
}
