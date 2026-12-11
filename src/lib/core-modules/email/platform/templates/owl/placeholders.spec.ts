import { describe, expect, it } from 'vitest'
import { placeholderVault } from './placeholders'

describe('placeholderVault (eigenEnterprise {{ variables }} through the Owl pipeline)', () => {
  it('swaps every placeholder for a letters-and-digits token and back', () => {
    const src = '<a href="{{ link | "https://x.io" }}">Hi {{ firstName }}, {{ firstName }}</a>'
    const vault = placeholderVault([src])
    const safe = vault.protect(src)
    expect(safe).not.toContain('{{')
    expect(safe).toMatch(/^<a href="eeph0q">Hi eeph1q, eeph1q<\/a>$/)
    expect(vault.placeholders).toEqual(['{{ link | "https://x.io" }}', '{{ firstName }}'])
    expect(vault.restore(safe, (p) => p)).toBe(src)
  })

  it('picks a token prefix no source contains, so authored text is never touched', () => {
    const src = 'eeph0q is a word here {{ a }}'
    const vault = placeholderVault([src])
    const safe = vault.protect(src)
    expect(safe).toBe('eeph0q is a word here eephz0q')
    expect(vault.restore(safe, () => 'A')).toBe('eeph0q is a word here A')
  })

  it('hands the resolver the original placeholder', () => {
    const vault = placeholderVault(['{{ n | "there" }}'])
    const safe = vault.protect('Hello {{ n | "there" }}')
    expect(vault.restore(safe, (p) => `[${p}]`)).toBe('Hello [{{ n | "there" }}]')
  })

  it('reads a placeholder whose quotes a serializer wrote as &quot; (an attribute value)', () => {
    const src = '<a href="{{ link | &quot;https://x.io&quot; }}">x</a>'
    const vault = placeholderVault([src])
    expect(vault.protect(src)).toBe('<a href="eeph0q">x</a>')
    expect(vault.placeholders).toEqual(['{{ link | "https://x.io" }}'])
  })
})
