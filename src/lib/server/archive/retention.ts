import { ARCHIVED_CLASSES, type ArchivedClass } from './types'

/** Retention periods by class (AO / HGB). Periods run from the end of the calendar year (§ 147 (4) AO). */
export const RETENTION_LAW: Record<ArchivedClass, { years: number; basis: string }> = {
  voucher: { years: 8, basis: '§ 147 Abs. 1 Nr. 4, Abs. 3 AO; § 257 Abs. 1 Nr. 4, Abs. 4 HGB' },
  business_letter: { years: 6, basis: '§ 147 Abs. 1 Nr. 2, 3 AO; § 257 Abs. 1 Nr. 2, 3 HGB' },
  books: { years: 10, basis: '§ 147 Abs. 1 Nr. 1 AO; § 257 Abs. 1 Nr. 1 HGB' },
  tax_other: { years: 6, basis: '§ 147 Abs. 1 Nr. 5 AO' },
}

/** Credit and financial institutions keep vouchers 10 years (BEG IV exception, § 147 (3) AO). */
export const FINANCIAL_INSTITUTION_VOUCHER_YEARS = 10

export type RetentionOptions = { financialInstitution: boolean }

export function isArchivedClass(cls: string): cls is ArchivedClass {
  return (ARCHIVED_CLASSES as readonly string[]).includes(cls)
}

export function retentionYears(cls: ArchivedClass, opts: RetentionOptions): number {
  if (!isArchivedClass(cls)) throw new Error(`"${cls}" is not an archived retention class (carriers and not-required documents are never archived)`)
  if (cls === 'voucher' && opts.financialInstitution) return FINANCIAL_INSTITUTION_VOUCHER_YEARS
  return RETENTION_LAW[cls].years
}

function yearOfDate(d: string): number {
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(d)
  if (!m) throw new Error(`not a YYYY-MM-DD date: ${d}`)
  return Number(m[1])
}

/**
 * The calendar year the period starts after: the later of the document date's and the receipt's
 * year, so a back-dated or late-received document is never released early (conservative).
 */
export function periodStartYear(documentDate: string | null, receivedAt: Date): number {
  const received = receivedAt.getUTCFullYear()
  return documentDate === null ? received : Math.max(yearOfDate(documentDate), received)
}

/** 'YYYY-12-31' of the year the retention period ends. */
export function retainUntil(cls: ArchivedClass, documentDate: string | null, receivedAt: Date, opts: RetentionOptions): string {
  const years = retentionYears(cls, opts)
  return `${periodStartYear(documentDate, receivedAt) + years}-12-31`
}
