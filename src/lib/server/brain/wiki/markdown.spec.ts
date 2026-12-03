import { describe, expect, it } from 'vitest'
import { pageLinks, parsePage, renderPage, slugPart, validateSection, WikiValidationError } from './markdown'

/** The wiki's page format (plan/phase-brain-wiki.md §3.2): rendered and parsed by code, never by a model. */
describe('wiki page markdown', () => {
  const a = '11111111-1111-4111-8111-111111111111'
  const b = '22222222-2222-4222-8222-222222222222'

  it('renders a page and parses it back to the same sections, citations per section', () => {
    const sections = [
      { anchor: 'overview', heading: 'Overview', text: 'Relaunch of the site for [[stakeholder/acme]].', cites: [a] },
      { anchor: 'status', heading: 'Status', text: 'Design done.\n\n- next: copy', cites: [a, b] },
    ]
    const body = renderPage('Website relaunch', sections)
    expect(body).toContain('# Website relaunch')
    expect(body).toContain('## Status {#status}')
    expect(body).toContain(`Sources: [^${a}] [^${b}]`)
    expect(parsePage(body)).toEqual({ title: 'Website relaunch', sections })
    expect(pageLinks(body)).toEqual(['stakeholder/acme'])
  })

  it('slug parts are lower-case ascii words joined by dashes', () => {
    expect(slugPart('Müller & Söhne GmbH')).toBe('muller-sohne-gmbh')
    expect(slugPart('  Q3 — Pricing!! ')).toBe('q3-pricing')
    expect(() => slugPart('—')).toThrow()
  })

  it('validates a model-written section: structure, links that resolve, citations of given items only', () => {
    const ctx = { slugs: new Set(['stakeholder/acme']), itemIds: new Set([a]) }
    expect(() => validateSection({ anchor: 'ok', heading: 'Ok', text: 'See [[stakeholder/acme]].', cites: [a] }, ctx)).not.toThrow()
    const bad = [
      { anchor: 'x', heading: 'X', text: 'See [[stakeholder/nope]].', cites: [a] },
      { anchor: 'x', heading: 'X', text: 'fine', cites: [b] },
      { anchor: 'x', heading: 'X', text: 'fine', cites: [] },
      { anchor: 'x', heading: 'X', text: '## smuggled heading', cites: [a] },
      { anchor: 'x', heading: 'X', text: 'Sources: [^x]', cites: [a] },
      { anchor: 'Bad Anchor', heading: 'X', text: 'fine', cites: [a] },
      { anchor: 'x', heading: 'two\nlines', text: 'fine', cites: [a] },
    ]
    for (const s of bad) expect(() => validateSection(s, ctx), JSON.stringify(s)).toThrow(WikiValidationError)
  })
})
