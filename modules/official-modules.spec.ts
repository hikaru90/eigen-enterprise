import { describe, expect, it } from 'vitest'
import { lockedModuleIds, officialSourceIds } from '$lib/module-host/source'

import { officialModuleIds } from '../scripts/module-build/official-modules.mjs'

/**
 * The official modules built from source (folders under modules/ with a release.json) come from ONE
 * source: scripts/module-build/official-modules.mjs reads and validates every release.json
 * (plan/phase-module-repos.md), so a module moving to its own repo edits no list. The boot loader's
 * own listing must agree with it. Since 2026-12-12 every official module comes from its own repo's
 * signed release (modules.lock.json): modules/ holds no official module source.
 */
describe('official modules', () => {
  it('the boot loader lists exactly the modules with a valid release.json, in the same order', () => {
    expect(officialSourceIds()).toEqual(officialModuleIds())
  })

  it('modules/ holds no official module source: every official module is pinned in modules.lock.json', () => {
    expect(officialModuleIds()).toEqual([])
    expect(lockedModuleIds()).toHaveLength(18) // 15 moved out of the core + support, crm and business-ledger (born in their own repos, 2026-12-14/15/22); the makers' four hubs left on 2026-12-22
  })
})
