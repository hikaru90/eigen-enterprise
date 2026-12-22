import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readModulesLock, readModulesNext } from '../../../scripts/modules-lock-file.mjs'
import { specifiers } from '../../../scripts/sdk-vendor.mjs'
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

/** Source without comments, so prose like `from "user"` is never read as an import. */
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

// Own SDK entries (eigen-sdk/official/<name>, outside the barrel) may each name the npm package they
// wrap; the barrel and every other file stay on zod / postgres / js-yaml.
// A key ending in / is a directory entry (eigen-sdk/official/office/...) and covers every file in it.
const ENTRY_PACKAGES: Record<string, string[]> = {
  'hostname.ts': ['tldts'],
  'brand-theme.ts': ['culori'],
  'office/': ['@borgar/fx', '@formulajs/formulajs', '@napi-rs/canvas', '@xmldom/xmldom', 'fflate', 'numfmt', 'pdf-lib', 'pdfjs-dist', 'xlsx'],
}

/** The npm package a bare specifier names (`pdf-lib/dist/x.js?url` → `pdf-lib`, `@borgar/fx/xlsx` → `@borgar/fx`). */
const packageOf = (spec: string) => spec.split('?')[0]!.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')

/** Whether `file` (relative to the SDK) is an own entry that may import `spec`'s package. */
const entryAllows = (file: string, spec: string) =>
  Object.entries(ENTRY_PACKAGES).some(([entry, packages]) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry) && packages.includes(packageOf(spec)))

describe('official-module SDK', () => {
  it('imports only its own files, node:* and the zod / postgres / js-yaml packages (no core, no module)', () => {
    for (const file of files(here)) {
      // The vendoring tool's own import parser, so the check sees exactly what sdk-vendor copies.
      const specs: string[] = specifiers(withoutComments(readFileSync(file, 'utf8')))
      for (const spec of specs) {
        const ok =
          spec.startsWith('node:') ||
          ['zod', 'postgres', 'js-yaml'].includes(spec) ||
          entryAllows(path.relative(here, file), spec) || (spec.startsWith('.') && !path.relative(here, path.resolve(path.dirname(file), spec)).startsWith('..'))
        expect(ok, `${path.relative(repo, file)}: ${spec}`).toBe(true)
      }
    }
  })

  it('every published directory is a byte copy of its module’s published/ (and nothing is missing)', () => {
    const published = path.join(here, 'published')
    const ids = readdirSync(published).filter((n) => statSync(path.join(published, n)).isDirectory())
    expect(ids).toContain('recap')
    // A module that left for its own repo (modules.lock.json) has no modules/<id>/ here: the copy is the
    // source of truth in the core (its repo publishes the same files); it still imports nothing.
    const locked = readModulesLock().map((e: { id: string }) => e.id)
    expect(locked).toContain('recap')
    // contribute-hub left the release (it runs on eigenEnterprise Cloud, 2026-12-22): its wire is what this
    // server's Make a wish sends to Cloud, so the core holds it and nothing else of it.
    expect(readdirSync(path.join(published, 'contribute-hub'))).toEqual(['wire.ts'])
    // Not released yet (modules.next.json): held like a locked one, unless a box build put its source here.
    const next = Object.keys(readModulesNext())
    for (const id of ids) {
      const own = path.join(repo, 'modules', id, 'published')
      if (locked.includes(id) || next.includes(id) || id === 'contribute-hub') {
        expect(existsSync(path.join(repo, 'modules', id)), `${id} is locked and must have no source dir`).toBe(false)
        for (const name of readdirSync(path.join(published, id)))
          expect(readFileSync(path.join(published, id, name), 'utf8'), `${id}/${name}`).not.toMatch(/^\s*import\s/m)
        continue
      }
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
        // island props for a module repo's component specs (ui/island-test.ts).
        '$lib/module-kit/shims/island.svelte',
        // domains on the SDK: the registrant form's empty prefill.
        '$lib/domains/registrant-defaults',
        // calendar on the SDK: its swipe gesture.
        '$lib/gestures/swipe-action',
        '$lib/gestures/swipe',
        // wave 5 (messages, calls, co-workers, drive, brand, website) on the SDK: their kit pieces, each
        // a client source the vendoring bound (scripts/sdk-vendor.mjs MAX_FILES) also counts.
        '$lib/ai-usage/billing',
        '$lib/ai-usage/format',
        '$lib/ai-usage/period',
        '$lib/app-update/detect',
        '$lib/app-update/state.svelte',
        '$lib/calls/call-presence.svelte',
        '$lib/calls/live-calls.svelte',
        '$lib/coworkers/action-feedback.svelte',
        '$lib/coworkers/action-result',
        '$lib/coworkers/ai-mark.svelte',
        '$lib/coworkers/mention-handle.svelte',
        '$lib/coworkers/open-profile',
        '$lib/coworkers/org-diagram.svelte',
        '$lib/gestures/side-swipe-action',
        '$lib/members/former-member',
        '$lib/memory/rhythm-line',
        '$lib/messages/presence',
        '$lib/messages/presence-dot.svelte',
        '$lib/messages/self-presence.svelte',
        '$lib/presence/company-presence.svelte',
        '$lib/presence/focus.svelte',
        '$lib/presence/presence-stack.svelte',
        '$lib/presence/stack-width',
        '$lib/presence/where',
        '$lib/profile/crop',
        '$lib/profile/profile',
        '$lib/pwa/badge',
        '$lib/pwa/notifications-banner.svelte',
        '$lib/shell/area-nav',
        '$lib/shell/href',
        '$lib/test/company-presence-double',
        '$lib/utils.js',
        '$lib/voice/clip-speech',
        '$lib/voice/dictation-field.svelte',
        '$lib/voice/dictation-insert',
        '$lib/voice/microphone',
        '$lib/voice/voice-message',
        // views, filters and sorts remembered per browser (owner 2026-12-21): contribute, brand, contacts, drive, search-console.
        '$lib/stores/remembered-view',
      ].includes(spec) ||
      spec.startsWith('./') ||
      // the SDK's own files next to the kit (eigen-sdk/official/documents, ...)
      (spec.startsWith('../') && !path.relative(here, path.resolve(here, 'ui', spec)).startsWith('..'))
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

/**
 * The value-import closure of an SDK entry: every file reached through `import`/`export … from`/
 * `import()` that is not type-only, followed through relative paths, `eigen-sdk/…` and `$lib/…`
 * (Svelte files by their scripts). Returns each Node builtin reached, with the file that imports it.
 */
function nodeBuiltinsReachedFrom(entry: string): string[] {
  const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))
  const resolve = (base: string): string => {
    const candidates = [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, `${base}.js`, `${base}.svelte.ts`, path.join(base, 'index.ts'), path.join(base, 'index.js')]
    const hit = candidates.find((c) => existsSync(c) && statSync(c).isFile())
    if (!hit) throw new Error(`cannot resolve ${base}`)
    return hit
  }
  const valueSpecs = (file: string): string[] => {
    let text = readFileSync(file, 'utf8')
    if (file.endsWith('.svelte')) text = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
    text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')
    const out: string[] = []
    for (const m of text.matchAll(/\b(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g)) {
      if (m[2]) continue // import type / export type
      const braces = /^\{([\s\S]*)\}$/.exec(m[3].trim())
      if (braces && braces[1].split(',').map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith('type '))) continue
      out.push(m[4])
    }
    for (const m of text.matchAll(/(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/g)) out.push(m[1])
    for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1])
    return out
  }
  const seen = new Set<string>()
  const found: string[] = []
  const walk = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const spec of valueSpecs(file)) {
      if (builtins.has(spec) || spec.startsWith('node:')) found.push(`${path.relative(repo, file)} → ${spec}`)
      else if (spec.startsWith('.')) walk(resolve(path.resolve(path.dirname(file), spec)))
      else if (spec === 'eigen-sdk' || spec.startsWith('eigen-sdk/')) walk(resolve(path.join(repo, 'contracts/sdk', spec.slice('eigen-sdk'.length))))
      else if (spec === '$lib' || spec.startsWith('$lib/')) walk(resolve(path.join(repo, 'src/lib', spec.slice(4))))
    }
  }
  walk(path.join(repo, entry))
  return found
}

describe('browser-safe SDK entries', () => {
  it('the barrel reaches no Node builtin (Svelte components and module islands import it)', () => {
    expect(nodeBuiltinsReachedFrom('contracts/sdk/official/index.ts')).toEqual([])
  })
  it('the UI kit reaches no Node builtin', () => {
    expect(nodeBuiltinsReachedFrom('contracts/sdk/official/ui/index.ts')).toEqual([])
  })
  it('the walker sees a builtin when one is there (the node-only entries)', () => {
    expect(nodeBuiltinsReachedFrom('contracts/sdk/official/hub-signing.ts')).toEqual(['contracts/sdk/official/hub-signing.ts → node:crypto'])
    expect(nodeBuiltinsReachedFrom('contracts/sdk/official/blob-hash.ts')).toEqual(['contracts/sdk/official/blob-hash.ts → node:crypto'])
  })
})
