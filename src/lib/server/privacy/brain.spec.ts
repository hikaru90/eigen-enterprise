import { describe, expect, it } from 'vitest'
import {
  BRAIN_PRIVACY_OFF,
  brainPrivacy,
  maskDedupePair,
  maskEmbeddingMap,
  maskEntityDetail,
  maskEntityList,
  maskEvidence,
  maskGraphMap,
  maskWikiHistory,
  maskWikiHits,
  maskWikiIndex,
  maskWikiLog,
  maskWikiPages,
} from './brain'

/** Privacy mode on the brain's reads (owner, 2026-12-14): stored data as is, what is shown masked. */

const olga = {
  userId: 'u-owner',
  terms: ['Olga Owner', 'olga@real.example', 'Olga O.'],
  entityIds: ['e-olga'],
  pageSlugs: ['person/olga-owner'],
  pageIds: ['p-olga'],
}
const bp = brainPrivacy([olga], 'Hidden person')

describe('the text mask', () => {
  it('replaces every identifier whole-word and case-insensitively, never inside another word', () => {
    expect(bp.text('Olga Owner met Acme; mail olga@REAL.example. See [[person/olga-owner]].')).toBe(
      'Hidden person met Acme; mail Hidden person. See [[Hidden person]].',
    )
    expect(bp.text('Olga Ownership is a different word')).toBe('Olga Ownership is a different word')
  })

  it('is a no-op with privacy mode off, and with nobody hidden', () => {
    expect(BRAIN_PRIVACY_OFF.text('Olga Owner')).toBe('Olga Owner')
    expect(brainPrivacy([], 'Hidden person').text('Olga Owner')).toBe('Olga Owner')
  })

  it('ignores terms too short to be safe', () => {
    expect(brainPrivacy([{ ...olga, terms: ['Al'] }], 'Hidden person').text('Al met Alice')).toBe('Al met Alice')
  })
})

describe('the brain reads, masked', () => {
  it('entity list leaves the hidden member out; entity_get reads "Hidden person" without aliases', () => {
    const list = [
      { id: 'e-olga', kind: 'person' as const, label: 'Olga Owner', memberUserId: 'u-owner', mentions: 9 },
      { id: 'e-acme', kind: 'organisation' as const, label: 'Acme', memberUserId: null, mentions: 3 },
    ]
    expect(maskEntityList(bp, list).map((e) => e.id)).toEqual(['e-acme'])
    expect(maskEntityList(BRAIN_PRIVACY_OFF, list)).toBe(list)
    const detail = {
      ...list[0]!,
      mergedFrom: null,
      aliases: ['Olga Owner', 'olga@real.example'],
      activity: [{ actor: 'Olga Owner', verb: 'emailed' as never, object: 'Acme', at: '', sourceModule: 'email', sourceKind: 'mail', sourceId: 'm1', ref: '/m' }],
      mentionedIn: [],
    }
    expect(maskEntityDetail(bp, detail)).toMatchObject({ label: 'Hidden person', aliases: [], activity: [{ actor: 'Hidden person', object: 'Acme' }] })
  })

  it('maps, dedupe labels, evidence', () => {
    const graph = { nodes: [{ id: 'e-olga', kind: 'person', label: 'Olga Owner', member: true, mentions: 9, modules: [] }], links: [], totalEntities: 1 }
    expect(maskGraphMap(bp, graph).nodes[0]!.label).toBe('Hidden person')
    const map = {
      points: [
        { id: 'p-olga', layer: 'wiki' as const, module: 'wiki', kind: 'person', label: 'Olga Owner', href: null, x: 0, y: 0 },
        { id: 'e-olga', layer: 'entity' as const, module: 'graph', kind: 'person', label: 'Olga O.', href: null, x: 0, y: 0 },
        { id: 'c1', layer: 'content' as const, module: 'email', kind: 'mail', label: 'Lunch with Olga Owner', href: '/m', x: 0, y: 0 },
      ],
      totals: { content: 1, wiki: 1, entity: 1 },
      method: 'fallback' as const,
    }
    expect(maskEmbeddingMap(bp, map).points.map((p) => [p.id, p.label])).toEqual([
      ['e-olga', 'Hidden person'],
      ['c1', 'Lunch with Hidden person'],
    ])
    const pair = { id: 'x', entityA: 'e-olga', entityB: 'e-2', aLabel: 'Olga Owner', bLabel: 'O. Owner', kind: 'person' as const, distance: 0.1, status: 'waiting' as const, decisionId: null, decidedBy: null, mergedInto: null, updatedAt: new Date(0) }
    expect(maskDedupePair(bp, pair)).toMatchObject({ aLabel: 'Hidden person', bLabel: 'O. Owner' })
    const evidence = [{ rank: 1, contentId: 'c', score: 1, sourceModule: 'email', sourceKind: 'mail', sourceId: 'm', ref: '/m', occurredAt: '', text: 'olga@real.example wrote', via: [] }]
    expect(maskEvidence(bp, evidence)[0]!.text).toBe('Hidden person wrote')
  })

  it('the wiki: the hidden person page is absent everywhere, every other text masked', () => {
    const entry = (slug: string, title: string) => ({ slug, kind: 'person' as const, title, indexLine: `${title}.`, sourceCount: 1, updatedAt: new Date(0) })
    const index = {
      groups: [{ kind: 'person' as const, entries: [entry('person/olga-owner', 'Olga Owner'), entry('person/mia', 'Mia')] }],
      markdown: '## person\n- [[person/olga-owner]] · Olga Owner — Olga Owner.\n- [[person/mia]] · Mia — reports to Olga Owner.',
      pages: 2,
    }
    const masked = maskWikiIndex(bp, index)
    expect(masked.groups[0]!.entries.map((e) => e.slug)).toEqual(['person/mia'])
    expect(masked.markdown).toBe('## person\n- [[person/mia]] · Mia — reports to Hidden person.')
    expect(masked.pages).toBe(1)

    const page = (slug: string, body: string) => ({ slug, kind: 'role' as const, title: 'CEO', indexLine: 'CEO: held by Olga Owner.', body, version: 1, entityKey: null, sourceCount: 0, updatedAt: new Date(0), sections: [] })
    expect(maskWikiPages(bp, [page('person/olga-owner', 'x'), page('role/ceo', '- [[person/olga-owner]]')])).toEqual([
      { ...page('role/ceo', '- [[Hidden person]]'), indexLine: 'CEO: held by Hidden person.' },
    ])
    expect(maskWikiHits(bp, [{ slug: 'person/olga-owner', kind: 'person', title: 'Olga Owner', indexLine: '', score: 1, lexicalRank: 1, vectorRank: null }])).toEqual([])
    expect(maskWikiLog(bp, [{ at: new Date(0), op: 'profile' as never, subject: 'Olga Owner', detail: 'created person/olga-owner', line: '[x] profile | Olga Owner' }])[0]).toMatchObject({
      subject: 'Hidden person',
      detail: 'created Hidden person',
      line: '[x] profile | Hidden person',
    })
    expect(maskWikiHistory(bp, 'person/olga-owner', [])).toBeNull()
    expect(maskWikiHistory(BRAIN_PRIVACY_OFF, 'person/olga-owner', [])).toEqual([])
  })
})
