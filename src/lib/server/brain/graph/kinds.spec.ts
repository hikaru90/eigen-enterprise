import { describe, expect, it } from 'vitest'
import { BRAIN_ACTIVITY_VERBS, BRAIN_ENTITY_KINDS, isBrainActivityVerb, isBrainEntityKind, normalizeEntityKey } from './kinds'

describe('company graph closed sets', () => {
  it('pins the entity kinds and the activity verbs', () => {
    expect(BRAIN_ENTITY_KINDS).toEqual(['person', 'project', 'organisation', 'deal', 'artifact', 'decision', 'commitment', 'product', 'role'])
    expect(BRAIN_ACTIVITY_VERBS.length).toBeGreaterThan(3)
    expect(isBrainEntityKind('project')).toBe(true)
    expect(isBrainEntityKind('Project')).toBe(false)
    expect(isBrainActivityVerb('works_on')).toBe(true)
    expect(isBrainActivityVerb('likes')).toBe(false)
  })

  it('normalises a key structurally (case, width, whitespace), never by meaning', () => {
    expect(normalizeEntityKey('  Acme   GmbH ')).toBe('acme gmbh')
    expect(normalizeEntityKey('ＡＣＭＥ')).toBe('acme')
    expect(normalizeEntityKey('Project "Orion".')).toBe('project orion')
    expect(() => normalizeEntityKey('  ')).toThrow()
  })
})
