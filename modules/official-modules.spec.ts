import { describe, expect, it } from 'vitest'
import { officialSourceIds } from '$lib/module-host/source'

/**
 * The ONE pinned list of official modules (folders under modules/ with a release.json).
 * Every other spec derives the set from `officialSourceIds()`; a module move edits only this list,
 * and a module silently disappearing (or appearing) fails here.
 */
describe('official modules', () => {
  it('are exactly these, loaded from their bundles at boot (after the compiled-in cut)', () => {
    expect(officialSourceIds()).toEqual([
      'brand',
      'calendar',
      'calls',
      'contacts',
      'contribute',
      'coworkers',
      'demo',
      'domains',
      'drive',
      'messages',
      'module-hub',
      'recap',
      'repos',
      'search-console',
      'traces',
      'website',
    ])
  })
})
