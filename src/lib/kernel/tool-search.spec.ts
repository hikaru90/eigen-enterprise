import type { ToolContext, ToolDescriptor } from './types'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { EMBEDDING_MAX_INPUTS_PER_CALL } from '../ai/embedding-batch'
import {
  createToolSearchTools,
  createToolVectorIndex,
  firstSentence,
  TOOL_SEARCH_TOOL_NAME,
  toolSearchText,
  type ToolSearchEmbedder,
  type ToolVectorStore,
} from './tool-search'

/**
 * kernel.tool_search (brain cost cut, 2026-12-15): rank the tools within the caller's reach by
 * embedding similarity to what they want to do, return one short line each + the top hit's
 * input schema. The embedding model is faked here: each text maps to a fixed vector, so the
 * ranking is deterministic and every gateway call is counted.
 */

/** A fake embedder: vectors by exact text, from `table`; unknown texts fail loud (a test bug). */
function fakeEmbedder(table: Record<string, number[]>, options: { model?: () => string; fail?: () => boolean } = {}) {
  const calls: Array<{ payerId: string; texts: string[] }> = []
  const models: string[] = []
  const embedder: ToolSearchEmbedder = {
    model: async (payerId) => {
      const model = options.model?.() ?? 'emb-1'
      models.push(`${payerId}:${model}`)
      return model
    },
    embed: async (payerId, texts) => {
      calls.push({ payerId, texts: [...texts] })
      if (options.fail?.()) throw new Error('gateway down')
      return texts.map((text) => {
        const v = table[text]
        if (!v) throw new Error(`fake embedder: no vector for "${text}"`)
        return v
      })
    },
  }
  return { embedder, calls, models }
}

function tool(name: string, summary: string, extra: Partial<ToolDescriptor> = {}): ToolDescriptor {
  return {
    name,
    module: name.split('.')[0]!,
    summary,
    inputSchema: z.object({ title: z.string(), due: z.string().optional() }).strict(),
    permission: { roles: ['admin', 'member'] },
    auditClass: 'read',
    handler: async () => ({}),
    ...extra,
  }
}

const reminders = tool('reminders.create', 'Create a reminder for the person. It fires at the time given.')
const tasks = tool('memory.create_task', 'Create a task in Memory. Tasks belong to a project.')
const drive = tool('drive.list', 'List the files in a Drive folder.')
const adminOnly = tool('website.create_page', 'Create a website page.', { permission: { roles: ['admin'] } })
const dormant = tool('dormant.ping', 'Ping the dormant module.')

const QUERY = 'remind me to sign the insurance'
const VECTORS: Record<string, number[]> = {
  [toolSearchText(reminders)]: [1, 0, 0],
  [toolSearchText(tasks)]: [0.8, 0.6, 0],
  [toolSearchText(drive)]: [0, 0, 1],
  // The query's own direction: the best fit, when the caller may run it.
  [toolSearchText(adminOnly)]: [1, 0.05, 0],
  [toolSearchText(dormant)]: [1, 0, 0],
  [QUERY]: [1, 0.05, 0],
}

const ctxOf = (roles: string[], id = 'p-1'): ToolContext => ({ principal: { id, kind: 'human', roles }, requestId: 'r-1' })

function searchTool(embedder: ToolSearchEmbedder, tools: ToolDescriptor[] = [reminders, tasks, drive, adminOnly, dormant]) {
  const [search] = createToolSearchTools({
    tools: () => [...tools, ...createToolSearchTools({ tools: () => [], isToolActive: async () => true, index: createToolVectorIndex(embedder) })],
    isToolActive: async (name) => !name.startsWith('dormant.'),
    index: createToolVectorIndex(embedder),
  })
  return search!
}

describe('firstSentence — a structural cut, never a reading', () => {
  it('ends at the first sentence end (. ! ? before a capital, a digit or the end)', () => {
    expect(firstSentence('Create a reminder. It fires later.', 140)).toBe('Create a reminder.')
    expect(firstSentence('Is it there? Then read it.', 140)).toBe('Is it there?')
    expect(firstSentence('Only one sentence.', 140)).toBe('Only one sentence.')
    expect(firstSentence('No end mark at all', 140)).toBe('No end mark at all')
  })

  it('does not end at "e.g." / "i.e." before a lower-case word, nor inside a version', () => {
    expect(firstSentence('Run a tool, e.g. drive.list or v1.2 of it. Then more.', 140)).toBe('Run a tool, e.g. drive.list or v1.2 of it.')
  })

  it('stops at a line break and folds runs of whitespace', () => {
    expect(firstSentence('List   files\nSecond line.', 140)).toBe('List files')
  })

  it('cuts a long sentence at a word boundary with an ellipsis, never over the limit', () => {
    const long = `Read ${'very '.repeat(60)}long text.`
    const cut = firstSentence(long, 100)
    expect(cut.length).toBeLessThanOrEqual(100)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut).not.toMatch(/\s…$/)
    // One unbroken word: a hard cut at the limit.
    expect(firstSentence('x'.repeat(300), 100)).toBe(`${'x'.repeat(99)}…`)
  })

  it('refuses a nonsensical limit', () => {
    expect(() => firstSentence('text', 1)).toThrow(/maxChars/)
  })
})

describe('the tool vector index', () => {
  it('ranks by cosine similarity, best first, at most `limit`', async () => {
    const { embedder } = fakeEmbedder(VECTORS)
    const index = createToolVectorIndex(embedder)
    const ranked = await index.rank([drive, tasks, reminders], QUERY, 2, 'p-1')
    expect(ranked.map((t) => t.name)).toEqual(['reminders.create', 'memory.create_task'])
  })

  it('embeds each tool text once per model: lazily, in batches, then from the cache; the query every call', async () => {
    const { embedder, calls } = fakeEmbedder(VECTORS)
    const index = createToolVectorIndex(embedder, { batchSize: 2 })
    await index.rank([reminders, tasks, drive], QUERY, 3, 'p-1')
    // Two tool batches (2 + 1) and the query.
    expect(calls.map((c) => c.texts.length).sort()).toEqual([1, 1, 2])
    expect(calls.filter((c) => c.texts.includes(QUERY))).toHaveLength(1)
    calls.length = 0
    await index.rank([reminders, tasks, drive], QUERY, 3, 'p-2')
    // Warm: only the query; the tool vectors are the process's, whoever asks.
    expect(calls).toEqual([{ payerId: 'p-2', texts: [QUERY] }])
  })

  it('never sends the gateway more texts per call than the embedding model takes (the provider refused 128)', async () => {
    expect(EMBEDDING_MAX_INPUTS_PER_CALL).toBe(32)
    const many = Array.from({ length: 3 * EMBEDDING_MAX_INPUTS_PER_CALL + 5 }, (_, i) => tool(`bulk.tool_${i}`, `Bulk tool number ${i}.`))
    const table: Record<string, number[]> = { [QUERY]: [1, 0, 0] }
    many.forEach((t, i) => (table[toolSearchText(t)] = [1, i + 1, 0]))
    const { embedder, calls } = fakeEmbedder(table)
    await createToolVectorIndex(embedder).rank(many, QUERY, 5, 'p-1')
    expect(Math.max(...calls.map((c) => c.texts.length))).toBe(EMBEDDING_MAX_INPUTS_PER_CALL)
    expect(calls.flatMap((c) => c.texts).filter((t) => t !== QUERY)).toHaveLength(many.length)
    expect(calls).toHaveLength(Math.ceil(many.length / EMBEDDING_MAX_INPUTS_PER_CALL) + 1)
  })

  it('refuses a batch size above the embedding model’s per-call limit', () => {
    const { embedder } = fakeEmbedder(VECTORS)
    expect(() => createToolVectorIndex(embedder, { batchSize: EMBEDDING_MAX_INPUTS_PER_CALL + 1 })).toThrow(/batchSize/)
    expect(() => createToolVectorIndex(embedder, { batchSize: 0 })).toThrow(/batchSize/)
  })

  it('re-embeds when the embedding model changes (the cache key is model + text)', async () => {
    let model = 'emb-1'
    const { embedder, calls } = fakeEmbedder(VECTORS, { model: () => model })
    const index = createToolVectorIndex(embedder)
    await index.rank([reminders], QUERY, 1, 'p-1')
    model = 'emb-2'
    calls.length = 0
    await index.rank([reminders], QUERY, 1, 'p-1')
    expect(calls.flatMap((c) => c.texts).sort()).toEqual([QUERY, toolSearchText(reminders)].sort())
  })

  it('concurrent searches share one computation per tool text', async () => {
    const { embedder, calls } = fakeEmbedder(VECTORS)
    const index = createToolVectorIndex(embedder)
    await Promise.all([index.rank([reminders, tasks], QUERY, 2, 'p-1'), index.rank([reminders, tasks], QUERY, 2, 'p-2')])
    expect(calls.flatMap((c) => c.texts).filter((t) => t !== QUERY).sort()).toEqual(
      [toolSearchText(reminders), toolSearchText(tasks)].sort(),
    )
  })

  it('an embedding failure fails the search loud (no keyword fallback); the next search tries again', async () => {
    let down = true
    const { embedder, calls } = fakeEmbedder(VECTORS, { fail: () => down })
    const index = createToolVectorIndex(embedder)
    await expect(index.rank([reminders, tasks], QUERY, 2, 'p-1')).rejects.toThrow(/gateway down/)
    down = false
    calls.length = 0
    expect((await index.rank([reminders, tasks], QUERY, 2, 'p-1')).map((t) => t.name)).toEqual(['reminders.create', 'memory.create_task'])
    expect(calls.flatMap((c) => c.texts)).toContain(toolSearchText(reminders))
  })

  it('a wrong vector count from the model fails loud', async () => {
    const embedder: ToolSearchEmbedder = { model: async () => 'emb-1', embed: async () => [] }
    await expect(createToolVectorIndex(embedder).rank([reminders], QUERY, 1, 'p-1')).rejects.toThrow(/returned 0 vectors/)
  })

  /** A store that outlives the index, as the database outlives the process. */
  function fakeStore() {
    const rows = new Map<string, Float32Array>()
    const store: ToolVectorStore = {
      load: async (keys) => new Map(keys.flatMap((k) => (rows.has(k) ? [[k, rows.get(k)!] as const] : []))),
      save: async (vectors) => vectors.forEach((v, k) => rows.set(k, v)),
    }
    return { rows, store }
  }

  it('after a restart reads the kept vectors and embeds only tools whose text is new', async () => {
    const { store } = fakeStore()
    const { embedder, calls } = fakeEmbedder(VECTORS)
    await createToolVectorIndex(embedder, { store }).rank([reminders, tasks], QUERY, 2, 'p-1')
    calls.length = 0
    const restarted = createToolVectorIndex(embedder, { store })
    const ranked = await restarted.rank([drive, tasks, reminders], QUERY, 3, 'p-1')
    expect(ranked.map((t) => t.name)).toEqual(['reminders.create', 'memory.create_task', 'drive.list'])
    expect(calls.flatMap((c) => c.texts).sort()).toEqual([QUERY, toolSearchText(drive)].sort())
  })

  it('a store that cannot be read fails the search loud; the next search tries again', async () => {
    const { store } = fakeStore()
    let down = true
    const flaky: ToolVectorStore = {
      ...store,
      load: async (keys) => {
        if (down) throw new Error('database down')
        return store.load(keys)
      },
    }
    const index = createToolVectorIndex(fakeEmbedder(VECTORS).embedder, { store: flaky })
    await expect(index.rank([reminders], QUERY, 1, 'p-1')).rejects.toThrow(/database down/)
    down = false
    expect(await index.rank([reminders], QUERY, 1, 'p-1')).toEqual([reminders])
  })

  it('a vector that could not be kept is logged; the search still answers', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { store } = fakeStore()
    const full: ToolVectorStore = { ...store, save: async () => Promise.reject(new Error('disk full')) }
    const index = createToolVectorIndex(fakeEmbedder(VECTORS).embedder, { store: full })
    expect(await index.rank([reminders], QUERY, 1, 'p-1')).toEqual([reminders])
    await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.stringContaining('tool vectors'), expect.any(Error)))
    logged.mockRestore()
  })

  it('nothing in reach: no gateway call at all', async () => {
    const { embedder, calls, models } = fakeEmbedder(VECTORS)
    expect(await createToolVectorIndex(embedder).rank([], QUERY, 5, 'p-1')).toEqual([])
    expect(calls).toEqual([])
    expect(models).toEqual([])
  })
})

describe('kernel.tool_search', () => {
  it('is a read every member, admin and agent may run', () => {
    const search = searchTool(fakeEmbedder(VECTORS).embedder)
    expect(search.name).toBe(TOOL_SEARCH_TOOL_NAME)
    expect(search.module).toBe('kernel')
    expect(search.auditClass).toBe('read')
    expect(search.permission.roles).toEqual(['admin', 'member', 'agent'])
  })

  it('returns the best tools in reach (name + first sentence ≤ 140) and the top hit’s input schema', async () => {
    const { embedder, calls } = fakeEmbedder(VECTORS)
    const out = await searchTool(embedder).handler(ctxOf(['member']), { query: QUERY, limit: 2 })
    expect(Object.keys(out as object).sort()).toEqual(['results', 'topSchema'])
    expect((out as { results: unknown }).results).toEqual([
      { name: 'reminders.create', summary: 'Create a reminder for the person.' },
      { name: 'memory.create_task', summary: 'Create a task in Memory.' },
    ])
    // The same strict projection `tool help` and MCP serve, so the next step can run it.
    expect((out as { topSchema: unknown }).topSchema).toMatchObject({
      type: 'object',
      properties: { title: { type: 'string' }, due: { type: 'string' } },
      required: ['title'],
    })
    // Paid by the caller.
    expect(new Set(calls.map((c) => c.payerId))).toEqual(new Set(['p-1']))
  })

  it('ranks only within the caller’s reach: roles, active modules, never itself', async () => {
    const member = await searchTool(fakeEmbedder(VECTORS).embedder).handler(ctxOf(['member']), { query: QUERY, limit: 10 })
    const names = (member as { results: Array<{ name: string }> }).results.map((r) => r.name)
    expect(names).not.toContain('website.create_page')
    expect(names).not.toContain('dormant.ping')
    expect(names).not.toContain(TOOL_SEARCH_TOOL_NAME)
    expect(names.sort()).toEqual(['drive.list', 'memory.create_task', 'reminders.create'])

    const admin = await searchTool(fakeEmbedder(VECTORS).embedder).handler(ctxOf(['admin', 'member']), { query: QUERY })
    expect((admin as { results: Array<{ name: string }> }).results[0]!.name).toBe('website.create_page')
  })

  it('`modules` narrows the reach, never widens it', async () => {
    const search = searchTool(fakeEmbedder(VECTORS).embedder)
    const narrowed = await search.handler(ctxOf(['member']), { query: QUERY, modules: ['drive', 'website'] })
    expect(narrowed).toMatchObject({ results: [{ name: 'drive.list' }] })
    const none = await search.handler(ctxOf(['member']), { query: QUERY, modules: [] })
    expect(none).toEqual({ results: [], topSchema: null })
  })

  it('defaults to 5 results and takes at most 10; an empty query is refused', async () => {
    const many = Array.from({ length: 12 }, (_, i) => tool(`drive.t${i}`, `Tool ${i}.`))
    const table: Record<string, number[]> = { [QUERY]: [1, 0, 0] }
    many.forEach((t, i) => (table[toolSearchText(t)] = [1, i / 10, 0]))
    const search = searchTool(fakeEmbedder(table).embedder, many)
    const out = (await search.handler(ctxOf(['member']), { query: QUERY })) as { results: unknown[] }
    expect(out.results).toHaveLength(5)
    const schema = search.inputSchema
    expect(schema.safeParse({ query: QUERY, limit: 10 }).success).toBe(true)
    expect(schema.safeParse({ query: QUERY, limit: 11 }).success).toBe(false)
    expect(schema.safeParse({ query: '   ' }).success).toBe(false)
    expect(schema.safeParse({ query: QUERY, extra: 1 }).success).toBe(false)
  })

  it('the output passes its declared schema (the registry parses every result)', async () => {
    const search = searchTool(fakeEmbedder(VECTORS).embedder)
    const out = await search.handler(ctxOf(['member']), { query: QUERY })
    expect(search.outputSchema!.safeParse(out).success).toBe(true)
  })
})
