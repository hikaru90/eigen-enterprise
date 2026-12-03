import { describe, expect, it, vi } from 'vitest'
import { EXTRACT_MAX_PARTS, EXTRACT_PART_CHARS, extractCompanyGraph, extractionParts, parseGraphExtraction } from './extract'

const reply = (content: string) => ({ choices: [{ message: { content } }] })

describe('parseGraphExtraction (strict)', () => {
  it('reads entities and relations', () => {
    const out = parseGraphExtraction(
      JSON.stringify({
        entities: [
          { name: 'Ana Ruiz', kind: 'person', email: 'Ana@Example.com' },
          { name: 'Orion', kind: 'project' },
        ],
        relations: [{ subject: 'Ana Ruiz', verb: 'leads', object: 'Orion' }],
      }),
    )
    expect(out.entities).toEqual([
      { name: 'Ana Ruiz', kind: 'person', email: 'ana@example.com' },
      { name: 'Orion', kind: 'project' },
    ])
    expect(out.relations).toEqual([{ subject: 'Ana Ruiz', verb: 'leads', object: 'Orion' }])
  })

  it('zero entities is a valid result', () => {
    expect(parseGraphExtraction('{"entities":[],"relations":[]}')).toEqual({ entities: [], relations: [] })
  })

  it('throws on invalid JSON, a missing array, an off-catalog kind or verb, or a dangling relation', () => {
    expect(() => parseGraphExtraction('not json')).toThrow()
    expect(() => parseGraphExtraction('[]')).toThrow(/object/)
    expect(() => parseGraphExtraction('{"relations":[]}')).toThrow(/entities/)
    expect(() => parseGraphExtraction('{"entities":[{"name":"X","kind":"city"}],"relations":[]}')).toThrow(/city/)
    expect(() =>
      parseGraphExtraction('{"entities":[{"name":"A","kind":"person"},{"name":"B","kind":"project"}],"relations":[{"subject":"A","verb":"likes","object":"B"}]}'),
    ).toThrow(/likes/)
    expect(() => parseGraphExtraction('{"entities":[{"name":"A","kind":"person"}],"relations":[{"subject":"A","verb":"leads","object":"Z"}]}')).toThrow(/Z/)
  })

  it('folds a name given twice into one entity', () => {
    const out = parseGraphExtraction('{"entities":[{"name":"Orion","kind":"project"},{"name":"orion","kind":"project"}],"relations":[]}')
    expect(out.entities).toHaveLength(1)
  })
})

describe('extractCompanyGraph', () => {
  it('asks the gateway in JSON mode with the closed catalogs in the prompt', async () => {
    const chat = vi.fn(async () => reply('{"entities":[],"relations":[]}'))
    await extractCompanyGraph({ payerUserId: 'u1', title: 'T', text: 'body' }, { chat })
    const call = (chat.mock.calls[0] as unknown as [Record<string, unknown>])[0]
    expect(call.responseFormat).toBe('json_object')
    expect(call.task).toBe('brain.entity_extraction')
    expect(JSON.stringify(call.messages)).toContain('organisation')
    expect(JSON.stringify(call.messages)).toContain('works_on')
  })

  it('throws when the reply has no content', async () => {
    await expect(extractCompanyGraph({ payerUserId: 'u1', title: 'T', text: 'b' }, { chat: async () => ({ choices: [] }) })).rejects.toThrow()
  })

  it('sends an explicit output budget', async () => {
    const chat = vi.fn(async () => reply('{"entities":[],"relations":[]}'))
    await extractCompanyGraph({ payerUserId: 'u1', title: 'T', text: 'body' }, { chat })
    expect((chat.mock.calls[0] as unknown as [{ maxTokens: number }])[0].maxTokens).toBeGreaterThanOrEqual(16384)
  })

  it('names finish_reason and token counts when the reply is empty', async () => {
    const chat = async () => ({ choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 1200, completion_tokens: 16384 } })
    await expect(extractCompanyGraph({ payerUserId: 'u1', title: 'T', text: 'b' }, { chat })).rejects.toThrow(/finish_reason=length.*completion_tokens=16384/)
  })

  it('reads a long text in parts and merges the extractions, relations spelled as the merged entities', async () => {
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${'word '.repeat(40)}`).join('\n\n')
    const replies = [
      '{"entities":[{"name":"Orion","kind":"project"},{"name":"Ana","kind":"person"}],"relations":[{"subject":"Ana","verb":"leads","object":"Orion"}]}',
      '{"entities":[{"name":"orion","kind":"project"},{"name":"Ben","kind":"person"}],"relations":[{"subject":"Ben","verb":"works_on","object":"orion"}]}',
    ]
    let n = 0
    const chat = vi.fn(async () => reply(replies[Math.min(n++, 1)]))
    const out = await extractCompanyGraph({ payerUserId: 'u1', title: 'T', text }, { chat })
    expect(chat.mock.calls.length).toBeGreaterThan(1)
    expect(out.entities.map((e) => e.name)).toEqual(['Orion', 'Ana', 'Ben'])
    expect(out.relations).toContainEqual({ subject: 'Ben', verb: 'works_on', object: 'Orion' })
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

describe('the item itself is not an entity', () => {
  it('drops an entity named as the item title, and relations naming it', () => {
    const out = parseGraphExtraction(
      '{"entities":[{"name":"Drawing_final.dwg","kind":"artifact"},{"name":"Ana","kind":"person"}],"relations":[{"subject":"Ana","verb":"delivered","object":"Drawing_final.dwg"}]}',
      { title: 'Drawing_final.dwg' },
    )
    expect(out).toEqual({ entities: [{ name: 'Ana', kind: 'person' }], relations: [] })
  })

  it('the prompt says not to extract the item title or file names', async () => {
    const chat = vi.fn(async () => reply('{"entities":[],"relations":[]}'))
    await extractCompanyGraph({ payerUserId: 'u1', title: '001_Text.txt', text: 'body' }, { chat })
    const prompt = JSON.stringify((chat.mock.calls[0] as unknown as [{ messages: unknown }])[0].messages)
    expect(prompt).toContain('never extract its own title or file name')
    expect(prompt).toContain('not a file name')
  })
})
