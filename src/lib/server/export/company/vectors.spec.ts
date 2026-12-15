import type { TablePlan } from './plan'
import { describe, expect, it } from 'vitest'
import { applyVectorImport, planVectorImport, vectorManifest, type VectorImportPorts } from './vectors'

const plan: TablePlan[] = [
  { table: 'thought', export: 'rows', sql: '', secret: [], hasPrivate: true },
  { table: 'brain_wiki_page_embedding', export: 'rows', sql: '', secret: [], hasPrivate: false },
  { table: 'brain_content', export: 'excluded', reason: 'sealed' },
]
const columns = {
  thought: [{ column: 'embedding', dimensions: 1536 }],
  brain_wiki_page_embedding: [{ column: 'embedding', dimensions: 1536 }],
  brain_content: [{ column: 'embedding', dimensions: 1536 }],
}

describe('vectorManifest', () => {
  it('records the embedding model and dimensions for every exported table with a vector column', () => {
    expect(vectorManifest(plan, columns, { model: 'openai/text-embedding-3-small', dimensions: 1536 })).toEqual({
      model: 'openai/text-embedding-3-small',
      dimensions: 1536,
      tables: [
        { table: 'thought', model: 'openai/text-embedding-3-small', columns: [{ column: 'embedding', dimensions: 1536 }] },
        { table: 'brain_wiki_page_embedding', model: 'openai/text-embedding-3-small', columns: [{ column: 'embedding', dimensions: 1536 }] },
      ],
    })
  })

  it('refuses a vector column whose dimensions differ from the model', () => {
    expect(() => vectorManifest(plan, { thought: [{ column: 'embedding', dimensions: 768 }] }, { model: 'm', dimensions: 1536 })).toThrow(/768/)
  })
})

describe('planVectorImport', () => {
  const manifest = vectorManifest(plan, columns, { model: 'm1', dimensions: 1536 })

  it('reuses the vectors when the target embeds with the same model and dimensions', () => {
    expect(planVectorImport(manifest, { model: 'm1', dimensions: 1536 }).map((d) => [d.table, d.action])).toEqual([
      ['thought', 'reuse'],
      ['brain_wiki_page_embedding', 'reuse'],
    ])
  })

  it('re-embeds on a different model, different dimensions, or a target without a pinned model', () => {
    for (const target of [{ model: 'm2', dimensions: 1536 }, { model: 'm1', dimensions: 768 }, { model: null, dimensions: 1536 }]) {
      expect(planVectorImport(manifest, target).every((d) => d.action === 'reembed')).toBe(true)
    }
  })
})

describe('applyVectorImport', () => {
  function fakePorts() {
    const written: Record<string, Record<string, unknown>[]> = {}
    const queued: Record<string, Record<string, unknown>[]> = {}
    const ports: VectorImportPorts = {
      writeRows: async (table, rows, opts) => {
        ;(written[table] ??= []).push(...rows.map((r) => ({ ...r, _indexed: opts.indexed })))
      },
      queueReembed: async (table, rows) => {
        ;(queued[table] ??= []).push(...rows)
      },
    }
    return { ports, written, queued }
  }
  const rows = {
    thought: [{ id: 't1', embedding: '[0.1,0.2]' }, { id: 't2', embedding: null }],
    brain_wiki_page_embedding: [{ page_id: 'p1', embedding: '[0.3]' }],
  }
  const manifest = vectorManifest(plan, columns, { model: 'm1', dimensions: 1536 })

  it('on a match writes the vectors as they are, marked indexed, and queues nothing', async () => {
    const { ports, written, queued } = fakePorts()
    const report = await applyVectorImport(manifest, { model: 'm1', dimensions: 1536 }, rows, ports)
    expect(written.thought).toEqual([{ id: 't1', embedding: '[0.1,0.2]', _indexed: true }, { id: 't2', embedding: null, _indexed: true }])
    expect(queued).toEqual({})
    expect(report).toEqual({ reused: 2, reembed: 0 })
  })

  it('on a mismatch drops the vectors and queues only the rows that carried one', async () => {
    const { ports, written, queued } = fakePorts()
    const report = await applyVectorImport(manifest, { model: 'm2', dimensions: 1536 }, rows, ports)
    expect(written.thought).toEqual([{ id: 't1', embedding: null, _indexed: false }, { id: 't2', embedding: null, _indexed: false }])
    expect(written.brain_wiki_page_embedding).toBeUndefined()
    expect(queued.thought).toEqual([{ id: 't1', embedding: null }])
    expect(queued.brain_wiki_page_embedding).toEqual([{ page_id: 'p1', embedding: null }])
    expect(report).toEqual({ reused: 0, reembed: 2 })
  })
})
