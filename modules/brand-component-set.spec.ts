import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readModulesLock } from '../scripts/modules-lock-file.mjs'
import { BRAND_COMPONENT_SET, BRAND_COMPONENT_SET_VERSION } from '../contracts/fixtures/brand-component-set'

/**
 * Brand's design-system view (B4 §3.4; hikaru90/ee-mod-brand system/component-set.ts) composes the
 * app's own shadcn components, never parallel look-alikes, so what the view shows is what the console
 * shows. The brand repo cannot check that (it has no src/lib/components/ui): this spec, moved here from
 * its component-set.spec.ts, checks the set (a snapshot of the pinned release) against the core's.
 */
const UI_DIR = path.resolve(import.meta.dirname, '../src/lib/components/ui')

describe('brand component set (B4 §3.4)', () => {
  it('the snapshot is of the pinned brand release (re-take it when the pin moves)', () => {
    const brand = readModulesLock().find((e: { id: string }) => e.id === 'brand')
    expect(brand?.version).toBe(BRAND_COMPONENT_SET_VERSION)
  })

  it('uses only the app’s existing shadcn components (no parallel ones)', () => {
    expect(BRAND_COMPONENT_SET.length).toBeGreaterThan(0)
    for (const entry of BRAND_COMPONENT_SET) {
      for (const ui of entry.uses) {
        expect(existsSync(path.join(UI_DIR, ui, 'index.ts')), `${entry.id} → ui/${ui}`).toBe(true)
      }
    }
  })
})
