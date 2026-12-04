import { describe, expect, it } from 'vitest'
import {
  effectiveUiLocale,
  memoryLanguageStore,
  readCompanyLanguage,
  readMyLanguage,
  setCompanyLanguage,
  setMyLanguage,
} from './language'

const admin = { id: 'a', role: 'admin' as const }
const member = { id: 'm', role: 'member' as const }

describe('company language (wish 1fa4af6f)', () => {
  it('a member without their own choice sees the company default; their own choice wins', async () => {
    const store = memoryLanguageStore()
    expect(await effectiveUiLocale('m', store)).toBe('en')
    await setCompanyLanguage(admin, { locale: 'de' }, { store })
    expect(await effectiveUiLocale('m', store)).toBe('de')
    await setMyLanguage(member, { locale: 'en' }, { store })
    expect(await effectiveUiLocale('m', store)).toBe('en')
    expect(await readMyLanguage(member, { store })).toEqual({
      locale: 'en',
      companyDefault: 'de',
      effective: 'en',
    })
    await setMyLanguage(member, { locale: null }, { store })
    expect(await readMyLanguage(member, { store })).toEqual({
      locale: null,
      companyDefault: 'de',
      effective: 'de',
    })
  })

  it('only the owner or an admin sets the company language', async () => {
    const store = memoryLanguageStore()
    await expect(setCompanyLanguage(member, { locale: 'de' }, { store })).rejects.toThrow(
      /owner or an admin/,
    )
    expect(await readCompanyLanguage(admin, { store })).toEqual({ locale: null, effective: 'en' })
    await setCompanyLanguage({ id: 'o', role: 'owner' }, { locale: 'de' }, { store })
    expect(await readCompanyLanguage(admin, { store })).toEqual({ locale: 'de', effective: 'de' })
  })
})
