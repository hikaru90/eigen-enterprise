import { expect, type BrowserContext, type Page } from './e2e-test'

/**
 * Self-hosted brand fonts (owner, 2026-12-09: a person's browser never contacts
 * Google Fonts). The box downloads the active set's families server-side
 * (src/lib/server/brand-theme/font-cache.ts) into BRAND_FONT_DIR (a throwaway
 * dir per harness shard, playwright.config.ts) and the root layout inlines
 * `<style data-brand-fonts>` with @font-face rules over /fonts/brand/<slug>/<hash>.woff2.
 */

export type BrandFace = { family: string; srcs: string[] }

/** Every Google Fonts request the browser makes in this context (expected: none). */
export function recordGoogleFontRequests(context: BrowserContext): string[] {
  const hits: string[] = []
  context.on('request', (request) => {
    const host = new URL(request.url()).hostname
    if (host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com') hits.push(request.url())
  })
  return hits
}

/** The layout's brand @font-face rules as the browser parsed them, src URLs absolute. */
export async function brandFontFaces(page: Page): Promise<BrandFace[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLStyleElement>('style[data-brand-fonts]')]
      .flatMap((el) => [...(el.sheet?.cssRules ?? [])])
      .filter((rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule)
      .map((rule) => ({
        family: rule.style.getPropertyValue('font-family').trim().replace(/^["']|["']$/g, ''),
        srcs: [...rule.style.getPropertyValue('src').matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(
          (m) => new URL(m[1], location.href).href,
        ),
      })),
  )
}

const families = (faces: BrandFace[]) => [...new Set(faces.map((f) => f.family))].sort()
/** The cache's directory name for these test families ("Source Serif 4" → "source-serif-4"). */
const slug = (family: string) => family.toLowerCase().replace(/ /g, '-')

/**
 * Reload until the layout's self-hosted @font-face rules cover exactly `want`
 * (a family's first request only starts its server-side download and renders
 * in the fallback stack), then prove every rule points at the box's own
 * /fonts/brand/<slug>/<hash>.woff2 and that each file is served as woff2.
 * Leaves the page reloaded: callers re-check hydration before interacting.
 */
export async function expectSelfHostedFamilies(page: Page, want: string[]): Promise<BrandFace[]> {
  await expect
    .poll(
      async () => {
        await page.reload()
        return families(await brandFontFaces(page))
      },
      {
        message: `self-hosted @font-face for ${want.join(', ')} (the box downloads each family from Google Fonts server-side on first need: it needs internet)`,
        timeout: 60_000,
        intervals: [1_000, 2_000, 3_000],
      },
    )
    .toEqual([...want].sort())

  const faces = await brandFontFaces(page)
  const origin = new URL(page.url()).origin
  const served = new Set<string>()
  for (const face of faces) {
    expect(face.srcs, `${face.family}: one src per rule`).toHaveLength(1)
    const src = new URL(face.srcs[0])
    expect(src.origin).toBe(origin)
    expect(src.pathname).toMatch(new RegExp(`^/fonts/brand/${slug(face.family)}/[0-9a-f]{16}\\.woff2$`))
    served.add(src.href)
  }
  for (const href of served) {
    const res = await page.request.get(href)
    expect(res.status(), href).toBe(200)
    expect(res.headers()['content-type']).toBe('font/woff2')
    expect((await res.body()).byteLength).toBeGreaterThan(0)
  }
  return faces
}

/**
 * The browser actually loads `family` from the box: its CSS-connected faces
 * reach `loaded` (bytes fetched from /fonts/brand and parsed as a font), none `error`.
 */
export async function expectBrandFontLoaded(page: Page, family: string): Promise<void> {
  const statuses = await page.evaluate(async (f) => {
    await document.fonts.load(`32px "${f}"`)
    return [...document.fonts]
      .filter((face) => face.family.replace(/^["']|["']$/g, '') === f)
      .map((face) => face.status)
  }, family)
  expect(statuses, `${family} faces`).toContain('loaded')
  expect(statuses, `${family} faces`).not.toContain('error')
}
