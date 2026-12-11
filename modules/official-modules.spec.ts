import { describe, expect, it } from 'vitest'
import { officialSourceIds } from '$lib/module-host/source'

import { officialModuleIds } from '../scripts/module-build/official-modules.mjs'

/**
 * The official modules (folders under modules/ with a release.json) come from ONE source:
 * scripts/module-build/official-modules.mjs reads and validates every release.json (plan/phase-module-repos.md),
 * so a module moving to its own repo edits no list. The boot loader's own listing must agree with it.
 */
describe('official modules', () => {
  it('the boot loader lists exactly the modules with a valid release.json, in the same order', () => {
    const ids = officialModuleIds()
    expect(ids.length).toBeGreaterThan(0)
    expect(officialSourceIds()).toEqual(ids)
  })
})
