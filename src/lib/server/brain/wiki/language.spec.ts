import { describe, expect, it } from 'vitest'
import { wikiLanguage, wikiWriteSystem } from './language'

// Live, 2026-12-03: ee-one's sources are German, but the pages came out in English (the prompt
// named no language), which also costs lexical search on German questions.
describe('the wiki’s language', () => {
  it('is the company language when one is set', async () => {
    await expect(wikiLanguage('owner', { companyLocale: async () => 'de', ownerLocale: async () => 'en' })).resolves.toBe('de')
  })

  it('is the company owner’s language while the company has none', async () => {
    await expect(wikiLanguage('owner', { companyLocale: async () => null, ownerLocale: async (o) => (o === 'owner' ? 'de' : 'en') })).resolves.toBe('de')
  })

  it('is named in the writer’s instructions', () => {
    expect(wikiWriteSystem('de')).toContain('German')
  })
})

// Live, 2026-12-03: the company page copied the go-to-market page's detail instead of linking it.
describe('the writer’s instructions', () => {
  it('keep the company page an overview that links the pages holding the detail', () => {
    expect(wikiWriteSystem('en')).toMatch(/slug "company".*overview/s)
  })
})
