import { describe, expect, it } from 'vitest'
import { periodStartYear, RETENTION_LAW, retainUntil } from './retention'

const plain = { financialInstitution: false }

describe('retention', () => {
  it('knows the four periods', () => {
    expect(Object.fromEntries(Object.entries(RETENTION_LAW).map(([k, v]) => [k, v.years]))).toEqual({ voucher: 8, business_letter: 6, books: 10, tax_other: 6 })
  })

  it('starts the period in the later year of document date and receipt', () => {
    expect(periodStartYear('2025-12-30', new Date('2026-01-03T10:00:00Z'))).toBe(2026)
    expect(periodStartYear('2027-01-05', new Date('2026-12-20T10:00:00Z'))).toBe(2027)
    expect(periodStartYear(null, new Date('2026-06-01T00:00:00Z'))).toBe(2026)
  })

  it('ends on 31 December of start year + period', () => {
    expect(retainUntil('voucher', '2026-03-01', new Date('2026-03-02T00:00:00Z'), plain)).toBe('2034-12-31')
    expect(retainUntil('business_letter', null, new Date('2026-03-02T00:00:00Z'), plain)).toBe('2032-12-31')
    expect(retainUntil('books', '2026-12-31', new Date('2027-01-02T00:00:00Z'), plain)).toBe('2037-12-31')
    expect(retainUntil('tax_other', null, new Date('2026-01-01T00:00:00Z'), plain)).toBe('2032-12-31')
  })

  it('keeps vouchers 10 years at a financial institution, other classes unchanged', () => {
    expect(retainUntil('voucher', null, new Date('2026-05-01T00:00:00Z'), { financialInstitution: true })).toBe('2036-12-31')
    expect(retainUntil('business_letter', null, new Date('2026-05-01T00:00:00Z'), { financialInstitution: true })).toBe('2032-12-31')
  })

  it('refuses carriers and not-required documents', () => {
    expect(() => retainUntil('carrier' as never, null, new Date(), plain)).toThrow(/never archived/)
    expect(() => retainUntil('not_required' as never, null, new Date(), plain)).toThrow(/never archived/)
  })

  it('refuses a malformed date', () => {
    expect(() => retainUntil('voucher', '26-1-1', new Date(), plain)).toThrow(/YYYY-MM-DD/)
  })
})
