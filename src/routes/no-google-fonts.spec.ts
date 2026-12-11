import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Owner, 2026-12-09: a person's browser never contacts Google Fonts. Brand
 * fonts are self-hosted by the box (src/lib/server/brand-theme/font-cache.ts,
 * the one place that talks to Google, server-side). Nothing the app, the
 * public pages or the rendered material/email ship may reference it.
 */
const ROOT = join(__dirname, '..', '..')
const ALLOWED = new Set([
  'src/lib/server/brand-theme/font-cache.ts',
  // The build-time picker preview screenshots (scripts, not a person's browser).
  'modules/brand/taxonomy/preview/render.ts',
  // The e2e helper that records browser requests to Google Fonts to assert there are none (test code, never shipped).
  'src/routes/e2e/brand-fonts.ts',
  // Email design inference: the server reads the company website's stylesheets (font services first) to learn its fonts; no browser request.
  'src/lib/core-modules/email/platform/design/site-facts.ts',
])

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|js|svelte|html|css|mjml|hbs)$/.test(name) && !/\.(spec|test|e2e)\.ts$/.test(name)) out.push(p)
  }
  return out
}

describe('no Google Fonts request from a browser', () => {
  it('the root layout emits self-hosted @font-face, no Google stylesheet or preconnect', () => {
    const layout = readFileSync(join(ROOT, 'src/routes/+layout.svelte'), 'utf8')
    expect(layout).not.toMatch(/fonts\.(googleapis|gstatic)\.com|googleFontLinks/)
    expect(layout).toContain('brandFontCss')
  })

  it('no shipped source references fonts.googleapis.com / fonts.gstatic.com', () => {
    const hits = ['src', 'modules', 'static']
      .flatMap((d) => walk(join(ROOT, d)))
      .map((p) => relative(ROOT, p))
      .filter((p) => !ALLOWED.has(p))
      .filter((p) => /fonts\.(googleapis|gstatic)\.com/.test(readFileSync(join(ROOT, p), 'utf8')))
    expect(hits).toEqual([])
  })
})
