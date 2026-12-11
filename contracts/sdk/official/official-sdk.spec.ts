import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { defineMessages } from './i18n'
import { PUBLISHED_DASHBOARD_SECTIONS } from './published'
import { officialTestContext, testToolContext } from './test-kernel'
import { toolError } from './tools'
import { bindOfficialHost } from './host'

/**
 * The official-module SDK (plan/phase-module-repos.md §2, §4 step 1): self-contained (vendorable
 * into a module repo), its published copies equal what each module publishes, its i18n refuses an
 * incomplete catalog, and its test kernel fails loud on what a test did not give.
 */
const here = import.meta.dirname
const repo = path.join(here, '../../..')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const abs = path.join(dir, name)
    // ui/ is the UI kit: re-exports of the core's components by design (its own test below).
    if (dir === here && name === 'ui') return []
    return statSync(abs).isDirectory() ? files(abs) : /\.ts$/.test(name) && !name.endsWith('.spec.ts') ? [abs] : []
  })
}

describe('official-module SDK', () => {
  it('imports only its own files, node:* and the zod / postgres / js-yaml packages (no core, no module)', () => {
    for (const file of files(here)) {
      const specs = [...readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!)
      for (const spec of specs) {
        const ok = spec.startsWith('node:') || ['zod', 'postgres', 'js-yaml'].includes(spec) || (spec.startsWith('.') && !path.relative(here, path.resolve(path.dirname(file), spec)).startsWith('..'))
        expect(ok, `${path.relative(repo, file)}: ${spec}`).toBe(true)
      }
    }
  })

  it('every published directory is a byte copy of its module’s published/ (and nothing is missing)', () => {
    const published = path.join(here, 'published')
    const ids = readdirSync(published).filter((n) => statSync(path.join(published, n)).isDirectory())
    expect(ids).toContain('recap')
    for (const id of ids) {
      const own = path.join(repo, 'modules', id, 'published')
      expect(readdirSync(path.join(published, id)).sort(), id).toEqual(readdirSync(own).sort())
      for (const name of readdirSync(own))
        expect(readFileSync(path.join(published, id, name), 'utf8'), `${id}/${name}`).toBe(readFileSync(path.join(own, name), 'utf8'))
      // A published file imports nothing, so the copy means the same wherever it sits.
      for (const name of readdirSync(own)) expect(readFileSync(path.join(own, name), 'utf8')).not.toMatch(/^\s*import\s/m)
    }
  })

  it('carries the recap’s dashboard section: after Needs you, half wide', () => {
    expect(PUBLISHED_DASHBOARD_SECTIONS).toEqual([{ id: 'recap', module: 'recap', after: 'needs_you', width: 'half' }])
  })

  it('i18n: a catalog must hold every language with the same keys; strings fill their parameters', () => {
    const msgs = defineMessages('x', { en: { hi: 'Hi {name}' }, de: { hi: 'Hallo {name}' } })
    expect(msgs.t('hi', 'de', { name: 'Anna' })).toBe('Hallo Anna')
    expect(() => msgs.t('hi', 'en')).toThrow(/needs the parameter name/)
    expect(() => defineMessages('x', { en: { a: 'A' } } as never)).toThrow(/no de strings/)
    expect(() => defineMessages('x', { en: { a: 'A', b: 'B' }, de: { a: 'A' } } as never)).toThrow(/missing b/)
    expect(() => defineMessages('x', { en: { a: 'A' }, de: { a: ' ' } })).toThrow(/empty/)
  })

  it('tool errors come from the bound host; unbound is a loud failure', () => {
    bindOfficialHost(undefined as never)
    expect(() => toolError('permission_denied', 'no')).toThrow(/no host is bound/)
    officialTestContext({ moduleId: 'x' })
    expect(toolError('permission_denied', 'no')).toMatchObject({ code: 'permission_denied', message: 'no' })
  })

  it('test kernel: what the test gave answers, everything else fails loud', async () => {
    const ctx = officialTestContext({ moduleId: 'x', active: ['x'], people: { members: async () => [{ id: 'u', name: 'U', roles: ['member'] }] } })
    expect(await ctx.activations.get('x')).toBe(true)
    expect(await ctx.activations.get('y')).toBe(false)
    expect(await ctx.people.members()).toHaveLength(1)
    await ctx.events.emit('x.done', { n: 1 })
    expect(ctx.emitted).toEqual([{ type: 'x.done', payload: { n: 1 } }])
    expect(() => ctx.data.db()).toThrow(/gave no data.db/)
    await expect(ctx.ports.get('y.port')).rejects.toMatchObject({ code: 'port_unavailable' })
    expect(testToolContext({ id: 'u' }).principal).toEqual({ id: 'u', kind: 'human', roles: ['member'] })
  })
})

describe('official-module UI kit (ui/)', () => {
  it('re-exports only core components, the route types, the title, the locale and the island-shimmed $app names', () => {
    const allowed = (spec: string) =>
      spec.startsWith('$lib/components/') ||
      ['$lib/module-kit/types', '$lib/shell/title', '$lib/paraglide/runtime', '$app/forms', '$app/state'].includes(spec) ||
      // contacts on the SDK: tables, dictation, the error shape, the other shimmed $app names, and the
      // browser doubles of ui/test-doubles.ts (component specs only).
      [
        '$lib/table/sort',
        '$lib/table/sortable-head.svelte',
        '$lib/voice/voice-dictation.svelte',
        '$lib/voice/transcribe-voice-clip',
        '$lib/errors/agent-report',
        '$app/navigation',
        '$app/paths',
        '$lib/test/voice-doubles',
        // calendar on the SDK: its swipe gesture.
        '$lib/gestures/swipe-action',
        '$lib/gestures/swipe',
      ].includes(spec) ||
      spec.startsWith('./')
    for (const name of readdirSync(path.join(here, 'ui')).filter((n) => n.endsWith('.ts'))) {
      const source = readFileSync(path.join(here, 'ui', name), 'utf8')
      for (const [, spec] of source.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g))
        expect(allowed(spec!), `contracts/sdk/official/ui/${name}: ${spec}`).toBe(true)
    }
  })
})

describe('the module hub’s U2 contracts (./u2)', () => {
  // Byte copies, so a module repo has them without the core; the core's own files stay the source.
  const COPIES: Record<string, string> = {
    'module-bundle.ts': 'contracts/module-bundle.ts',
    'module-manifest.ts': 'contracts/module-manifest.ts',
    'module-receipt.ts': 'contracts/module-receipt.ts',
    'module-workload.ts': 'contracts/module-workload.ts',
    'module-hub-test-key.ts': 'contracts/fixtures/module-hub-test-key.ts',
    'oss-operator-secret-keys.mjs': 'scripts/oss-operator-secret-keys.mjs',
  }
  it('every file in u2/ is a byte copy of its core source (and nothing else is there)', () => {
    expect(readdirSync(path.join(here, 'u2')).sort()).toEqual(Object.keys(COPIES).sort())
    for (const [name, source] of Object.entries(COPIES))
      expect(readFileSync(path.join(here, 'u2', name), 'utf8'), name).toBe(readFileSync(path.join(repo, source), 'utf8'))
  })
})
