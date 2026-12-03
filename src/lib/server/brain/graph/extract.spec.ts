import { describe, expect, it, vi } from 'vitest'
import { extractCompanyGraph, parseGraphExtraction } from './extract'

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
})
