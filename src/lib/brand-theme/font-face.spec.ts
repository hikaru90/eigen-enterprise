import { describe, expect, it } from 'vitest'
import { fontFaceCss, fontSlug, localFontUrl, parseFontFaceCss, type BrandFontFace } from './font-face'

const GOOGLE_CSS = `/* latin-ext */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/inter/v13/ext.woff2) format('woff2');
  unicode-range: U+0100-02AF, U+1E00-1E9F;
}
/* latin */
@font-face {
  font-family: 'Inter';
  font-style: italic;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/inter/v13/latin.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}
@font-face { font-family: 'X'; font-weight: 400; src: url(https://x.example/a.ttf) format('truetype'); }
@font-face { font-family: 'X'; font-weight: 400}body{color:red; src: url(https://x.example/b.woff2); }
`

const face = (over: Partial<BrandFontFace> = {}): BrandFontFace => ({
  weight: '400',
  style: 'normal',
  unicodeRange: null,
  file: '0123456789abcdef.woff2',
  ...over,
})

describe('fontSlug', () => {
  it('lowercase dashed ASCII; nothing path-like survives', () => {
    expect(fontSlug('IBM Plex Mono')).toBe('ibm-plex-mono')
    expect(fontSlug('../../etc/passwd')).toBe('etc-passwd')
    expect(fontSlug('日本')).toBeNull()
  })
})

describe('parseFontFaceCss', () => {
  it('reads the woff2 faces of a css2 stylesheet; other formats are skipped', () => {
    expect(parseFontFaceCss(GOOGLE_CSS)).toEqual([
      { url: 'https://fonts.gstatic.com/s/inter/v13/ext.woff2', weight: '400 700', style: 'normal', unicodeRange: 'U+0100-02AF, U+1E00-1E9F' },
      { url: 'https://fonts.gstatic.com/s/inter/v13/latin.woff2', weight: '400', style: 'italic', unicodeRange: 'U+0000-00FF' },
    ])
  })

  it("reads Google's /l/font?kit= faces declared format('woff2') (no .woff2 suffix); other formats stay skipped", () => {
    const css = `/* latin */
@font-face {
  font-family: 'Source Serif 4';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(https://fonts.gstatic.com/l/font?kit=vEFF2_tTDB4M7&skey=1d2b3a&v=v15) format('woff2');
  unicode-range: U+0000-00FF;
}
@font-face {
  font-family: 'Source Serif 4';
  font-weight: 700;
  src: url(https://fonts.gstatic.com/l/font?kit=abc&skey=1d2b3a&v=v15) format('truetype');
}`
    expect(parseFontFaceCss(css)).toEqual([
      { url: 'https://fonts.gstatic.com/l/font?kit=vEFF2_tTDB4M7&skey=1d2b3a&v=v15', weight: '400', style: 'normal', unicodeRange: 'U+0000-00FF' },
    ])
  })
})

describe('fontFaceCss', () => {
  it('emits @font-face rules over the box-local URLs, never Google', () => {
    const css = fontFaceCss('Inter', [face({ unicodeRange: 'U+0000-00FF' }), face({ weight: '700', style: 'italic' })], (f) =>
      localFontUrl('inter', f),
    )
    expect(css).toBe(
      [
        '@font-face{font-family:"Inter";font-style:normal;font-weight:400;font-display:swap;src:url("/fonts/brand/inter/0123456789abcdef.woff2") format("woff2");unicode-range:U+0000-00FF;}',
        '@font-face{font-family:"Inter";font-style:italic;font-weight:700;font-display:swap;src:url("/fonts/brand/inter/0123456789abcdef.woff2") format("woff2");}',
      ].join('\n'),
    )
    expect(css).not.toMatch(/googleapis|gstatic/)
  })

  it('cannot be broken out of: hostile family names and manifest entries are neutralised', () => {
    const css = fontFaceCss('A"};</style><script>', [face(), face({ weight: '400;} body{x' }), face({ file: '../x' })], (f) => localFontUrl('a', f))
    expect(css).toBe(
      '@font-face{font-family:"A/stylescript";font-style:normal;font-weight:400;font-display:swap;src:url("/fonts/brand/a/0123456789abcdef.woff2") format("woff2");}',
    )
  })
})
