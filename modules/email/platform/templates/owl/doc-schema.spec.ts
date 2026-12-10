import { describe, expect, it } from 'vitest'
import { readOwlDoc } from './doc-schema'
import { OWL_BASE_LAYOUT } from './starters'
import { serializeOwlDoc } from './studio'

const ok = { owl: 'v1', shell: OWL_BASE_LAYOUT.html, sections: [], preheader: 'Hi', slotValues: {} }

describe('readOwlDoc (the stored body of an owl template)', () => {
  it('reads a valid doc', () => {
    const read = readOwlDoc(serializeOwlDoc(ok as never))
    expect(read.ok).toBe(true)
  })

  it('refuses what is not JSON, another version, a shell without the sections anchor, duplicate section ids', () => {
    expect(readOwlDoc('<p>html</p>')).toEqual({ ok: false, reason: 'The email builder document is not valid JSON.' })
    expect(readOwlDoc(JSON.stringify({ ...ok, owl: 'v2' })).ok).toBe(false)
    const noAnchor = readOwlDoc(JSON.stringify({ ...ok, shell: '<html><body></body></html>' }))
    expect(noAnchor.ok).toBe(false)
    if (!noAnchor.ok) expect(noAnchor.reason).toContain('owl:sections')
    const section = { id: 's1', key: 'text', label: 'Text', html: '<p>x</p>' }
    const dup = readOwlDoc(JSON.stringify({ ...ok, sections: [section, section] }))
    expect(dup.ok).toBe(false)
    if (!dup.ok) expect(dup.reason).toContain('share one id')
  })

  it('refuses unknown fields instead of dropping them', () => {
    expect(readOwlDoc(JSON.stringify({ ...ok, extra: 1 })).ok).toBe(false)
  })
})
