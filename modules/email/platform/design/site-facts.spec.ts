import { describe, expect, it } from 'vitest'
import { cssRules, extractLogoUrl, extractStylesheetUrls, inlineCss, parseFontFaces, siteFacts, uniqueFontsByFamily, visibleText } from './site-facts'

// Ported from Owlery's design-asset-fetch-service.test.ts (the URL safety check is fetchPublicUrl's now).

describe('extractLogoUrl', () => {
  const base = new URL('https://brand.example/')
  it('prefers apple-touch-icon', () => {
    const html = `<link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/apple-touch-icon.png">`
    expect(extractLogoUrl(html, base)).toBe('https://brand.example/apple-touch-icon.png')
  })
  it('then the largest declared icon', () => {
    const html = `<link rel="icon" href="/16.png" sizes="16x16"><link rel="icon" href="/192.png" sizes="192x192">`
    expect(extractLogoUrl(html, base)).toBe('https://brand.example/192.png')
  })
  it('falls back to og:image', () => {
    expect(extractLogoUrl(`<meta property="og:image" content="https://cdn.example/logo.png">`, base)).toBe('https://cdn.example/logo.png')
  })
  it('falls back to the header img', () => {
    expect(extractLogoUrl(`<header><img src="/logo.png" alt="Brand"></header>`, base)).toBe('https://brand.example/logo.png')
  })
  it('none declared: null', () => {
    expect(extractLogoUrl('<p>hi</p>', base)).toBeNull()
  })
})

describe('extractStylesheetUrls', () => {
  const base = new URL('https://brand.example/')
  it('puts font services first and keeps the site’s stylesheets', () => {
    const html = `<link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><link rel="preload" as="font" href="/x.woff2">`
    const urls = extractStylesheetUrls(html, base)
    expect(urls[0]).toContain('fonts.googleapis.com')
    expect(urls).toContain('https://brand.example/app.css')
    expect(urls).not.toContain('https://brand.example/x.woff2')
  })
})

describe('parseFontFaces / uniqueFontsByFamily', () => {
  it('prefers the woff2 source', () => {
    const css = `@font-face { font-family: 'Inter'; src: url('./inter.woff') format('woff'), url('./inter.woff2') format('woff2'); }`
    const faces = parseFontFaces(css, 'https://cdn.example/fonts/styles.css')
    expect(faces).toHaveLength(1)
    expect(faces[0]!.family).toBe('Inter')
    expect(faces[0]!.url).toBe('https://cdn.example/fonts/inter.woff2')
  })
  it('keeps the first face per family', () => {
    const out = uniqueFontsByFamily([
      { family: 'Inter', url: 'a', format: 'woff2' },
      { family: 'Inter', url: 'b', format: 'woff2' },
      { family: 'Roboto', url: 'c', format: 'woff2' },
    ])
    expect(out.map((f) => f.url)).toEqual(['a', 'c'])
  })
})

describe('siteFacts (what the CSS uses, counted — never judged)', () => {
  const css = `
    :root { --brand-primary: #0A2540; --surface: rgb(255, 255, 255); }
    /* comment { color: #123456 } */
    body { color: #222; font-family: "Söhne", Helvetica, sans-serif; background-color: #fff; }
    .btn { background: #0a2540; color: #ffffff; border-radius: 0.5rem; }
    h1, h2 { font: 700 32px/1.2 'Tiempos', Georgia, serif; color: #0A2540 }
    .ghost { color: rgba(0,0,0,0.4) }
    @media (max-width: 600px) { .btn { border-radius: 8px } }
  `
  const facts = siteFacts(css, [{ family: 'Söhne', url: 'https://x/s.woff2', format: 'woff2' }])

  it('counts colours as hex with properties, selectors and custom-property names', () => {
    const navy = facts.colors.find((c) => c.hex === '#0a2540')!
    expect(navy.count).toBe(3)
    expect(navy.variables).toEqual(['--brand-primary'])
    expect(navy.properties).toEqual(expect.arrayContaining(['background', 'color']))
    expect(facts.colors[0]!.hex).toBe('#0a2540')
    expect(facts.colors.map((c) => c.hex)).not.toContain('#123456')
    // Translucent colours are not brand colours to offer.
    expect(facts.colors.map((c) => c.hex)).not.toContain('#000000')
  })
  it('names font families (generic families skipped) and whether the site ships the font', () => {
    expect(facts.fonts.map((f) => f.family)).toEqual(expect.arrayContaining(['Söhne', 'Tiempos']))
    expect(facts.fonts.find((f) => f.family === 'Söhne')!.hasFontFace).toBe(true)
  })
  it('counts corner radii in px', () => {
    expect(facts.radii).toEqual([{ value: '8px', count: 2, selectors: ['.btn'] }])
  })
  it('reads <style> blocks and style attributes', () => {
    const inline = inlineCss('<style>a{color:#f00}</style><div style="background:#00f">')
    expect(cssRules(inline).map((r) => r.selector)).toEqual(['a', '[inline]'])
  })
})

describe('visibleText', () => {
  it('drops scripts, styles and tags', () => {
    expect(visibleText('<script>x()</script><style>a{}</style><h1>Hello</h1> <p>world&nbsp;!</p>')).toBe('Hello world !')
  })
})
