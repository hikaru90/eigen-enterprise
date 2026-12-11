import { describe, expect, it } from 'vitest'
import { APP_DEFAULT_TOKENS, checkEmailTokens, emailTokenProblem, withEmailDesign, type EmailBrand } from './brand'
import { normalizeTemplateTags } from './service'

const base: EmailBrand = { source: 'visual_set', companyName: 'Acme', tokens: { ...APP_DEFAULT_TOKENS, primary: '#123456' } }

describe('withEmailDesign (Marketing mail › Design on top of the Brand)', () => {
  it('the Brand stays the base; set values win for email only', () => {
    const out = withEmailDesign(base, { primary: '#F60', font: "'Söhne', Arial, sans-serif" })
    expect(out.tokens.primary).toBe('#ff6600')
    expect(out.tokens.font).toBe("'Söhne', Arial, sans-serif")
    expect(out.tokens.surface).toBe(base.tokens.surface)
    expect(out.emailDesign).toEqual(['primary', 'font'])
    expect(base.tokens.primary).toBe('#123456')
  })
  it('nothing set: the Brand as it is', () => {
    expect(withEmailDesign(base, {})).toBe(base)
  })
  it('a stored value that is not valid fails loud, never skipped', () => {
    expect(() => withEmailDesign(base, { primary: 'blue' })).toThrow(/hex colour/)
  })
})

describe('emailTokenProblem / checkEmailTokens', () => {
  it('checks each kind of value by its structure', () => {
    expect(emailTokenProblem('primary', '#abc')).toBeNull()
    expect(emailTokenProblem('radius', '8px')).toBeNull()
    expect(emailTokenProblem('radius', '8rem')).toMatch(/pixel/)
    expect(emailTokenProblem('font', 'Inter, sans-serif; } body { color:red')).toMatch(/font stack/)
    expect(emailTokenProblem('glow', '1px')).toMatch(/not an email design token/)
    expect(checkEmailTokens({ border: '#ABCDEF' })).toEqual({ border: '#abcdef' })
  })
})

describe('normalizeTemplateTags (Owlery)', () => {
  it('trims, lower-cases, dedupes and caps', () => {
    expect(normalizeTemplateTags([' News ', 'news', '', 'Onboarding'])).toEqual(['news', 'onboarding'])
    expect(normalizeTemplateTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(20)
    expect(normalizeTemplateTags(['x'.repeat(60)])[0]).toHaveLength(40)
  })
})
