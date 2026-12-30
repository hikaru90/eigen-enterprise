import { describe, expect, it } from 'vitest'
import { emailFontCss, emailFontStack, facesForEmail, loadEmailFonts, withEmailFonts, type EmailFontFace } from './email-fonts'

const face = (over: Partial<EmailFontFace> = {}): EmailFontFace => ({ weight: '400', style: 'normal', unicodeRange: null, url: '/fonts/brand/inter/ab.woff2', format: 'woff2', ...over })

describe('the brand’s font in a mail', () => {
  it('falls back to installed fonts of the same kind', () => {
    expect(emailFontStack('--font-sans', '"Inter", sans-serif')).toBe(`"Inter", 'Helvetica Neue', Arial, sans-serif`)
    expect(emailFontStack('--font-display', '"Source Serif 4", serif')).toBe(`"Source Serif 4", Georgia, 'Times New Roman', serif`)
    expect(emailFontStack('--font-sans', undefined)).toBeNull()
  })

  it('names one file once, for all its weights, without italics', () => {
    expect(facesForEmail([face(), face({ weight: '700' }), face({ weight: '300', url: '/x' }), face({ style: 'italic', url: '/i' })])).toEqual([face({ weight: '400 700' })])
  })

  it('names only the files whose characters the mail uses, where Outlook does not look', () => {
    const fonts = [{ family: "In'ter", faces: [face({ unicodeRange: 'U+0000-00FF' }), face({ unicodeRange: 'U+0400-04FF', url: '/cyrillic' })] }]
    const css = emailFontCss(fonts, 'Grüße')
    expect(css).toMatch(/^@media screen\{@font-face\{font-family:'Inter'/)
    expect(css).not.toContain('/cyrillic')
    expect(withEmailFonts('<html><head></head><body>a</body></html>', fonts)).toContain('<!--[if mso]>')
    expect(withEmailFonts('<html><head></head></html>', [])).toBe('<html><head></head></html>')
    expect(() => withEmailFonts('<p>a</p>', fonts)).toThrow(/no head/)
  })

  it('takes the company’s own font file first, and a mail does not wait for one that cannot be had', async () => {
    const source = { slug: (f: string) => f.toLowerCase(), recentlyFailed: () => false, ensure: async () => Promise.reject(new Error('offline')) }
    const out = await loadEmailFonts({ font: '"Inter", sans-serif', headingFont: '"Acme", serif' }, source, [{ name: 'acme', path: '/api/mail/assets/f', mime: 'font/woff2' }])
    expect(out).toEqual([{ family: 'Acme', faces: [{ weight: '100 900', style: 'normal', unicodeRange: null, url: '/api/mail/assets/f', format: 'woff2' }] }])
  })

  it('takes the design system’s own files where no font was uploaded for email; when they cannot be read, the box’s copies', async () => {
    const none = { ensure: async () => [{ weight: '400', style: 'normal' as const, unicodeRange: null, file: 'a.woff2' }], recentlyFailed: () => false, slug: () => 'geist-serif' }
    const face = { weight: '100 900', style: 'normal' as const, unicodeRange: null, url: '/api/mail/assets/1', format: 'woff2' }
    const tokens = { headingFont: "'Geist Serif', serif" }
    expect(await loadEmailFonts(tokens, none as never, [], async (families) => families.map((family) => ({ family, faces: [face] })))).toEqual([{ family: 'Geist Serif', faces: [face] }])
    const [box] = await loadEmailFonts(tokens, none as never, [], async () => { throw new Error('no') })
    expect(box!.faces[0]!.url).toContain('a.woff2')
  })
})
