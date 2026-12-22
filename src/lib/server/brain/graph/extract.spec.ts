import { describe, expect, it, vi } from 'vitest'
import {
  chatContent,
  EXTRACT_MAX_PARTS,
  EXTRACT_PART_CHARS,
  extractCompanyGraph,
  extractionParts,
  MAX_RELATION_ENTITIES,
  namesMessages,
  parseNames,
  type EntityKindChoice,
  type GraphPart,
  type GraphReader,
  type RelationChoice,
} from './extract'

const item = (text = 'body', title = 'T') => ({ id: 'i1', source: 'messages.message', title, text })

/** A reader whose Clef answers come from tables; counts every call. */
function reader(o: {
  worth?: boolean
  names?: (part: GraphPart) => { name: string; email?: string }[]
  kinds?: Record<string, EntityKindChoice>
  verbs?: Record<string, RelationChoice>
}) {
  const r = {
    worthReading: vi.fn(async () => o.worth ?? true),
    names: vi.fn(async (part: GraphPart) => (o.names ?? (() => []))(part)),
    kinds: vi.fn(async (_p: GraphPart, names: readonly string[]) => names.map((n) => o.kinds?.[n] ?? 'none')),
    relations: vi.fn(async (_p: GraphPart, pairs: readonly { subject: { name: string }; object: { name: string } }[]) =>
      pairs.map((p) => o.verbs?.[`${p.subject.name}>${p.object.name}`] ?? 'none'),
    ),
  }
  return r satisfies GraphReader
}

describe('parseNames (strict)', () => {
  it('reads names, lower-cases an email, keeps a name once', () => {
    expect(parseNames(JSON.stringify({ names: [{ name: 'Ana Ruiz', email: 'Ana@Example.com' }, { name: 'Orion' }, { name: 'orion' }] }))).toEqual([
      { name: 'Ana Ruiz', email: 'ana@example.com' },
      { name: 'Orion' },
    ])
  })

  it('zero names is a valid result', () => {
    expect(parseNames('{"names":[]}')).toEqual([])
  })

  it('throws on invalid JSON, a missing array or a nameless entry', () => {
    expect(() => parseNames('not json')).toThrow()
    expect(() => parseNames('[]')).toThrow(/object/)
    expect(() => parseNames('{"entities":[]}')).toThrow(/names/)
    expect(() => parseNames('{"names":[{"email":"a@b.c"}]}')).toThrow(/no name/)
  })

  it('drops the item itself (its title)', () => {
    expect(parseNames('{"names":[{"name":"Drawing_final.dwg"},{"name":"Ana"}]}', { title: 'Drawing_final.dwg' })).toEqual([{ name: 'Ana' }])
  })
})

describe('extractCompanyGraph: Clef decides, the LLM only copies names', () => {
  it('asks no LLM when Clef says the text names nothing worth tracking', async () => {
    const r = reader({ worth: false })
    expect(await extractCompanyGraph(item('thanks, sounds good 👍'), r)).toEqual({ entities: [], relations: [] })
    expect(r.worthReading).toHaveBeenCalledOnce()
    expect(r.names).not.toHaveBeenCalled()
  })

  it('kinds and relations come from Clef; `none` drops a name or a pair', async () => {
    const r = reader({
      names: () => [{ name: 'Ana', email: 'ana@x.io' }, { name: 'Orion' }, { name: 'Anlage 1' }],
      kinds: { Ana: 'person', Orion: 'project', 'Anlage 1': 'none' },
      verbs: { 'Ana>Orion': 'leads' },
    })
    const out = await extractCompanyGraph(item('Ana leads Orion, see Anlage 1.'), r)
    expect(out.entities).toEqual([
      { name: 'Ana', kind: 'person', email: 'ana@x.io' },
      { name: 'Orion', kind: 'project' },
    ])
    expect(out.relations).toEqual([{ subject: 'Ana', verb: 'leads', object: 'Orion' }])
    // Ordered pairs of the kept entities only: Ana>Orion and Orion>Ana.
    expect((r.relations.mock.calls[0] as unknown as [GraphPart, unknown[]])[1]).toHaveLength(2)
  })

  it('asks about relations among at most MAX_RELATION_ENTITIES entities of a part', async () => {
    const names = Array.from({ length: MAX_RELATION_ENTITIES + 4 }, (_, i) => ({ name: `Org ${i}` }))
    const r = reader({ names: () => names, kinds: Object.fromEntries(names.map((n) => [n.name, 'organisation' as const])) })
    const out = await extractCompanyGraph(item('many orgs'), r)
    expect(out.entities).toHaveLength(names.length)
    expect((r.relations.mock.calls[0] as unknown as [GraphPart, unknown[]])[1]).toHaveLength(MAX_RELATION_ENTITIES * (MAX_RELATION_ENTITIES - 1))
  })

  it('throws when Clef answers a different number than asked', async () => {
    const r = { ...reader({ names: () => [{ name: 'Ana' }] }), kinds: async () => [] as EntityKindChoice[] }
    await expect(extractCompanyGraph(item(), r)).rejects.toThrow(/brain.entity_kind/)
  })

  it('reads a long text in parts and merges them, relations spelled as the merged entities', async () => {
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${'word '.repeat(40)}`).join('\n\n')
    let n = 0
    const r = reader({
      names: () => (n++ === 0 ? [{ name: 'Orion' }, { name: 'Ana' }] : [{ name: 'orion' }, { name: 'Ben' }]),
      kinds: { Orion: 'project', orion: 'project', Ana: 'person', Ben: 'person' },
      verbs: { 'Ana>Orion': 'leads', 'Ben>orion': 'works_on' },
    })
    const out = await extractCompanyGraph(item(text), r)
    expect(r.names.mock.calls.length).toBeGreaterThan(1)
    expect(out.entities.map((e) => e.name)).toEqual(['Orion', 'Ana', 'Ben'])
    expect(out.relations).toContainEqual({ subject: 'Ben', verb: 'works_on', object: 'Orion' })
  })
})

describe('the names call', () => {
  it('asks only for names: no kinds, no verbs, never the item title or file names', () => {
    const prompt = namesMessages({ item: item('body', '001_Text.txt'), text: 'body', index: 0, of: 1 })
      .map((m) => m.content)
      .join('\n')
    expect(prompt).toContain('"names"')
    expect(prompt).toContain("Never list the item's own title or file name")
    expect(prompt).not.toContain('works_on')
    expect(prompt).not.toContain('"kind"')
  })

  it('names finish_reason and token counts when the reply is empty', () => {
    expect(() => chatContent({ choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 1200, completion_tokens: 8192 } })).toThrow(
      /finish_reason=length.*completion_tokens=8192/,
    )
    expect(() => chatContent({ choices: [] })).toThrow()
  })
})

describe('extractionParts', () => {
  it('a short text is one part; a long one is cut at breaks, bounded, the rest marked truncated', () => {
    expect(extractionParts('short')).toEqual(['short'])
    const long = 'x '.repeat(EXTRACT_PART_CHARS * EXTRACT_MAX_PARTS)
    const parts = extractionParts(long)
    expect(parts).toHaveLength(EXTRACT_MAX_PARTS)
    expect(parts.every((p) => p.length <= EXTRACT_PART_CHARS + 20)).toBe(true)
    expect(parts.at(-1)).toMatch(/truncated/)
  })
})
