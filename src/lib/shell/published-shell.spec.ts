import { describe, expect, it } from 'vitest'
import { officialModuleIds } from '../../../scripts/module-build/official-modules.mjs'
import { PUBLISHED_SHELL } from '../../../contracts/sdk/official/published'
import { SHELL_ICONS } from '../../../contracts/sdk/official/shell'
import { CORE_PLUGIN_ROUTES, PLUGIN_ROUTES } from '$lib/plugins/routes'
import { CORE_ICONS, iconFor } from './module-icon'
import { CORE_BLURBS, ownerModuleBlurb } from './module-copy'
import { CORE_EVENTS, KERNEL_EVENTS } from '$lib/kernel/event-catalog'
import { readModulesNext } from '../../../scripts/modules-lock-file.mjs'
import { readModuleRepos } from '$lib/module-host/module-repos'

/**
 * Shell contributions (contracts/sdk/official/shell.ts): every official module (a modules/<id>/
 * with a release.json, or one that releases from its own repo: modules.lock.json, modules.next.json)
 * publishes its routes, icon, blurb and events itself, and no core table names an official module any more — so extracting a module edits no core file.
 */
const OFFICIAL: string[] = [...new Set([...officialModuleIds(), ...readModuleRepos().keys(), ...Object.keys(readModulesNext())])]

describe('published shell contributions', () => {
  it('every official module publishes exactly one, under its own id (and nothing else does)', () => {
    expect(PUBLISHED_SHELL.map((s) => s.module).sort()).toEqual([...OFFICIAL].sort())
  })

  it('no core table names an official module', () => {
    for (const id of OFFICIAL) {
      expect(Object.hasOwn(CORE_PLUGIN_ROUTES, id), `plugin routes: ${id}`).toBe(false)
      expect(Object.hasOwn(CORE_ICONS, id), `icons: ${id}`).toBe(false)
      expect(Object.hasOwn(CORE_BLURBS, id), `blurbs: ${id}`).toBe(false)
    }
    const kernelEmitters = Object.values(KERNEL_EVENTS).map((e) => e.module)
    expect(kernelEmitters.filter((m) => OFFICIAL.includes(m))).toEqual([])
  })

  it('the core tables read every contribution as published', () => {
    for (const shell of PUBLISHED_SHELL) {
      if (shell.routes) expect(PLUGIN_ROUTES[shell.module]?.page, shell.module).toBe(shell.routes.page)
      else expect(PLUGIN_ROUTES[shell.module], shell.module).toBeUndefined()
      if (shell.icon) expect(SHELL_ICONS, shell.module).toContain(shell.icon)
      if (shell.blurb !== null) expect(ownerModuleBlurb(shell.module, 'manifest')).toBe(shell.blurb)
      else expect(ownerModuleBlurb(shell.module, 'manifest')).toBe('manifest')
      for (const [type, def] of Object.entries(shell.events)) {
        expect(def.module, type).toBe(shell.module)
        expect(CORE_EVENTS[type as keyof typeof CORE_EVENTS], type).toEqual(def)
      }
    }
  })

  it('an official module without an icon gets the generic box, like any unknown module', () => {
    for (const shell of PUBLISHED_SHELL.filter((s) => !s.icon)) expect(iconFor(shell.module)).toBe(iconFor('weather'))
  })
})
