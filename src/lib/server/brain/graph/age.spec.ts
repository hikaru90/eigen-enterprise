import { describe, expect, it, vi } from 'vitest'
import { assertReaderScopedCypher, contentProjectionStatements, runCompanyBrainRead } from './age'

describe('company_brain AGE projection', () => {
  it('every edge carries the content’s access keys', () => {
    const stmts = contentProjectionStatements({
      contentId: 'c1',
      itemId: 'i1',
      accessKeys: ['u:a', 'u:b'],
      entities: [
        { id: 'e1', kind: 'person', label: 'Ana' },
        { id: 'e2', kind: 'project', label: 'Orion' },
      ],
      activity: [{ actorEntityId: 'e1', verb: 'leads', objectEntityId: 'e2' }],
    })
    const edges = stmts.filter((s) => /:(MENTIONS|ACTIVITY|ENTITY_RELATES) /.test(s))
    expect(edges).toHaveLength(4)
    for (const s of edges) expect(s).toContain("access_keys: ['u:a', 'u:b']")
  })

  it('a read without $reader_keys, or with other keys, is refused', async () => {
    const run = vi.fn(async () => [])
    expect(() => assertReaderScopedCypher('MATCH (c:Content) RETURN c', { reader_keys: ['*'] }, ['*'])).toThrow(/reader_keys/)
    await expect(
      runCompanyBrainRead(run, ['u:a', '*'], 'MATCH (c:Content) UNWIND c.access_keys AS k WITH c, k WHERE k IN $reader_keys RETURN DISTINCT c.id', { reader_keys: ['u:b', '*'] }, 'id agtype'),
    ).rejects.toThrow()
    await runCompanyBrainRead(run, ['u:a', '*'], 'MATCH (c:Content) UNWIND c.access_keys AS k WITH c, k WHERE k IN $reader_keys RETURN DISTINCT c.id', { reader_keys: ['u:a', '*'] }, 'id agtype')
    expect(run).toHaveBeenCalledTimes(1)
  })
})
