import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  brandFontFaceCss,
  createBrandFontCache,
  inlineBrandFontFaceCss,
  resolveBrandFontDir,
  type FontFetch,
} from './font-cache'

const CSS = `@font-face {
  font-family: 'Inter'; font-style: normal; font-weight: 400;
  src: url(https://fonts.gstatic.com/s/inter/a.woff2) format('woff2'); unicode-range: U+0000-00FF;
}
@font-face {
  font-family: 'Inter'; font-style: normal; font-weight: 700;
  src: url(https://fonts.gstatic.com/s/inter/a.woff2) format('woff2'); unicode-range: U+0000-00FF;
}`

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'brand-fonts-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function fakeFetch(opts: { offline?: boolean; rangedStatus?: number } = {}) {
  const calls: string[] = []
  const f: FontFetch = async (url) => {
    calls.push(url)
    if (opts.offline) throw new TypeError('fetch failed')
    if (url.includes('css2')) {
      if (url.includes(':wght@') && opts.rangedStatus) return new Response('', { status: opts.rangedStatus })
      return new Response(CSS)
    }
    return new Response(new Uint8Array([119, 79, 70, 50, 1, 2, 3]))
  }
  return { f, calls }
}

const flush = () => new Promise((r) => setTimeout(r, 20))

describe('resolveBrandFontDir', () => {
  it('BRAND_FONT_DIR, else $EE_STATE_DIR/brand-fonts, else refuses', () => {
    expect(resolveBrandFontDir({ BRAND_FONT_DIR: '/x' })).toBe('/x')
    expect(resolveBrandFontDir({ EE_STATE_DIR: '/s' })).toBe('/s/brand-fonts')
    expect(() => resolveBrandFontDir({})).toThrow(/not configured/)
  })
})

describe('brand font cache', () => {
  it('first need: no rule yet (fallback stack), the download runs once in the background; then box-local @font-face', async () => {
    const { f, calls } = fakeFetch()
    const cache = createBrandFontCache({ dir: () => dir, fetch: f })
    expect(await brandFontFaceCss(cache, ['Inter'])).toBe('')
    expect(await brandFontFaceCss(cache, ['Inter'])).toBe('')
    // Join the background download (ensure shares the job in flight, it does not fetch again) instead of a fixed wait.
    await cache.ensure('Inter')
    // One stylesheet + one shared file (both weights point at it), fetched server-side only once.
    expect(calls.filter((c) => c.includes('css2'))).toHaveLength(1)
    expect(calls.filter((c) => c.endsWith('.woff2'))).toHaveLength(1)
    const css = await brandFontFaceCss(cache, ['Inter'])
    expect(css).toMatch(/^@font-face\{font-family:"Inter";font-style:normal;font-weight:400;.*src:url\("\/fonts\/brand\/inter\/[0-9a-f]{16}\.woff2"\)/)
    expect(css).toContain('font-weight:700')
    expect(css).not.toMatch(/googleapis|gstatic/)
    const files = (await readdir(join(dir, 'inter'))).sort()
    expect(files).toHaveLength(2)
    expect(files).toContain('faces.json')
    const file = files.find((x) => x.endsWith('.woff2'))!
    expect(await cache.file('inter', file)).toEqual(new Uint8Array([119, 79, 70, 50, 1, 2, 3]))
    expect(await cache.file('inter', '../faces.json')).toBeNull()
    expect(await cache.file('..', file)).toBeNull()
    // A fresh process reads the stored copy without fetching.
    const again = fakeFetch()
    expect(await brandFontFaceCss(createBrandFontCache({ dir: () => dir, fetch: again.f }), ['Inter'])).toBe(css)
    expect(again.calls).toEqual([])
  })

  it('a static family that 400s the weight range falls back to its default face', async () => {
    const { f, calls } = fakeFetch({ rangedStatus: 400 })
    const cache = createBrandFontCache({ dir: () => dir, fetch: f })
    expect((await cache.ensure('Inter')).length).toBe(2)
    expect(calls.filter((c) => c.includes('css2'))).toHaveLength(2)
  })

  it('offline: no rule, no broken page, error logged, no retry storm', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { f, calls } = fakeFetch({ offline: true })
    const cache = createBrandFontCache({ dir: () => dir, fetch: f })
    expect(await brandFontFaceCss(cache, ['Inter'])).toBe('')
    await flush()
    expect(await brandFontFaceCss(cache, ['Inter'])).toBe('')
    await flush()
    expect(calls).toHaveLength(1)
    expect(err).toHaveBeenCalled()
    expect(await readdir(dir)).toEqual([])
    err.mockRestore()
  })

  it('unconfigured storage leaves the page on its fallback stack', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cache = createBrandFontCache({ dir: () => resolveBrandFontDir({}), fetch: fakeFetch().f })
    expect(await brandFontFaceCss(cache, ['Inter'])).toBe('')
    err.mockRestore()
  })

  it('inline: awaits the download and embeds the files as data URLs (for headless renders)', async () => {
    const cache = createBrandFontCache({ dir: () => dir, fetch: fakeFetch().f })
    const css = await inlineBrandFontFaceCss(cache, ['Inter'])
    expect(css).toContain('src:url("data:font/woff2;base64,d09GMgECAw==") format("woff2")')
    expect(css).not.toMatch(/https?:/)
  })
})
